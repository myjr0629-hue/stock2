// ============================================================================
// /api/cron/push — sends scheduled push notifications (Morning Brief / Closing
// Report) to all registered devices via FCM. Triggered by Vercel Cron.
//   ?type=morning | closing   (default: closing)
//   ?dry=1   (2026-10-12) 보내지 않고 «지금 보낼 페이로드»(ko/en/ja 제목·본문·AI 판정 사유)·대상 수·관문 상태만 돌려준다.
//            발송 표식·통계를 쓰지 않는다. &date=YYYY-MM-DD 로 마감 본문을 그날 브리프로 미리 볼 수 있다(모닝은 저장본이 하루치뿐이라 오늘만).
// Auth: Authorization: Bearer ${CRON_SECRET}  (or ?secret=) — same as other crons.
// 마감 회차(vercel.json): 22:10Z · 22:20Z · 22:40Z. [T51c 2026-11-07] 첫 회차 22:00→22:10Z — 관문이 «오늘 섹터 10개 완료 표식 + 오늘 리포트»를
//   요구하는데 스냅샷이 21:42~22:00Z·리포트가 22:04Z 로 옮겨졌다(공식 종가 전환 16:31 ET 뒤). 리포트 생성 실측 48초~2분57초(11/4~11/6) → 22:10Z.
//
// ★2026-10-12 본문 «AI 한 줄»(lib/push/aiLine) — 제목은 그대로, 본문만: 모닝 = 오늘(ET) AI 모닝 브리핑 첫 문장, 마감 = 앱이 보여 주는
//   크로스섹터 브리프의 marketOverview.summary 첫 문장. 템플릿·degraded·금지어·예측어·언어 혼입 등은 예전 정적 문구로.
// 마감 본문은 숫자가 포함된 오늘 판정 한 줄만 사용한다. 제목·전체/마감 알림 선호는 유지한다.
// ★2026-10-12 계측 — 실제 발송마다 push:stats:{type}:{ET날짜}(TTL 60일): 대상·성공·실패·토글로 끈 기기·언어·플랫폼별 + 본문 판정. scripts/mkt-push.js 가 읽는다.
// ============================================================================
import { NextResponse } from 'next/server';
import { sendPushByType, previewMorning, previewClosing, PUSH_CONTENT, type PushSendStats } from '@/lib/push/send';
import { getFromCache, setInCache } from '@/services/redisClient';
import { MORNING_PREPARE_MS } from '@/lib/push/morningMine';
import { closingPushHolidayReason } from '@/lib/push/closingHoliday';
import { morningAiLines, closingAiLines, etToday, PUSH_LOCALES, type AiLineResult, type MorningBriefRecord, type PushLocale } from '@/lib/push/aiLine';
import { selectServedBrief } from '@/lib/ai/crossBriefServe';
import { reportPushPath } from '@/lib/app/reportLink';
import { MARKET_WHY_PUSH_SWITCH, marketPushLines, marketWhyKey, type MarketWhyDoc } from '@/lib/ai/marketMove';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const started = Date.now();
  // [Security] CRON_SECRET check — mirrors the other cron routes.
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  const { searchParams } = new URL(request.url);
  const secretParam = searchParams.get('secret');

  if (process.env.NODE_ENV === 'production' && cronSecret) {
    const isHeaderValid = authHeader === `Bearer ${cronSecret}`;
    const isParamValid = secretParam === cronSecret;
    if (!isHeaderValid && !isParamValid) {
      console.warn('[Cron/Push] Unauthorized request');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const type = searchParams.get('type') === 'morning' ? 'morning' : 'closing';

  // [TEST] ?test=1 (with a valid secret) bypasses the report-ready + de-dupe gates
  // and sends immediately — lets us verify real delivery on demand without waiting
  // for the 08:00/17:00 ET publication. Secret-guarded by the auth check above.
  // ?dry=1 이 함께 오면 절대 보내지 않는다(드라이런이 우선).
  if (searchParams.get('test') === '1' && searchParams.get('dry') !== '1') {
    try {
      const result = await sendPushByType(type);
      console.log(`[Cron/Push] TEST type=${type} sent=${result.sent}/${result.total} pruned=${result.pruned}`);
      return NextResponse.json({ ok: true, test: true, type, ...result });
    } catch (err: any) {
      console.error('[Cron/Push] TEST send failed:', err?.message || err);
      return NextResponse.json({ ok: false, error: err?.message || 'send failed' }, { status: 500 });
    }
  }

  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const dry = searchParams.get('dry') === '1';

  // 1) Verify the report/brief was ACTUALLY generated TODAY before notifying — never
  //    send a premature or empty push if generation was delayed or failed.
  const gate = await checkReady(type, todayET);
  if (!dry && !gate.ready) {
    return NextResponse.json({ ok: gate.reason === 'market-holiday', skipped: true, reason: gate.reason, type });
  }

  // 2) De-dupe: the morning cron fires at two UTC times (one per DST season, so the
  //    push always lands ~10min after 08:00 ET), and Vercel may retry — only ever send
  //    one push per type per ET day.
  const sentKey = `push:sent:${type}:${todayET}`;
  const alreadySent = await getFromCache<string>(sentKey);

  if (dry) {
    // 드라이런 — 보내지 않는다. 표식·통계도 쓰지 않는다.
    const dateParam = searchParams.get('date');
    const previewDate = type === 'closing' && /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') ? dateParam! : todayET;
    const lines = await composeLines(type, previewDate);
    let targets: Record<string, unknown> | null = null;
    try {
      const { plan, summary } = type === 'closing' ? await previewClosing(previewDate) : await previewMorning(previewDate);
      const count = (p: 'ios' | 'android') => Object.fromEntries(PUSH_LOCALES.map((l) => [l, plan.targets[p][l].length]));
      targets = { total: plan.total, ios: count('ios'), android: count('android'), optedOut: plan.optedOut, noRecord: plan.noRecord, seen1d: plan.seen1d, seen7d: plan.seen7d, new7d: plan.new7d, [type === 'closing' ? 'closingWhy' : 'morningMine']: summary };
    } catch { targets = { error: 'plan failed' }; }
    const payloads = Object.fromEntries(PUSH_LOCALES.map((l) => [l, {
      title: PUSH_CONTENT[type][l].title,
      body: lines[l].line ?? PUSH_CONTENT[type][l].body,
      path: reportPushPath(type, l, previewDate),
      url: reportPushPath(type, l, previewDate, true),
      ai: !!lines[l].line,
      reason: lines[l].reason,
    }]));
    return NextResponse.json({ ok: true, dry: true, type, todayET, previewDate, gate, alreadySent: alreadySent || null, payloads, targets });
  }

  if (alreadySent) {
    return NextResponse.json({ ok: true, skipped: true, reason: 'already-sent', type });
  }

  try {
    // 본문 AI 한 줄 — 무슨 일이 있어도 발송을 막지 않는다(실패 = 정적 문구)
    const lines = await composeLines(type, todayET);
    const bodies = Object.fromEntries(PUSH_LOCALES.map((l) => [l, lines[l].line])) as Record<PushLocale, string | null>;
    // 준비 관문·토큰 읽기가 늦어져도 제한 시간의 후반부는 기존 전송·정리용으로 남긴다.
    const morningDeadline = started + maxDuration * 1000 / 2;
    const result = type === 'closing'
      ? await sendPushByType('closing', { bodies, reportDate: todayET, whyDeadline: started + maxDuration * 1000 / 2 })
      : Date.now() + MORNING_PREPARE_MS >= morningDeadline
        ? await sendPushByType(type, { bodies, reportDate: todayET, morningDeadline })
        : await sendPushByType(type, { bodies, reportDate: todayET });
    await setInCache(sentKey, new Date().toISOString(), 60 * 60 * 18);
    await writeStats(type, todayET, result.stats, lines);
    const aiTag = PUSH_LOCALES.map((l) => `${l}:${lines[l].line ? 'ai' : lines[l].reason}`).join(',');
    console.log(`[Cron/Push] type=${type} sent=${result.sent}/${result.total} targets=${result.stats.targets} optedOut=${result.stats.optedOut} pruned=${result.pruned} body=${aiTag}`);
    return NextResponse.json({ ok: true, type, total: result.total, sent: result.sent, pruned: result.pruned, targets: result.stats.targets, optedOut: result.stats.optedOut, body: aiTag });
  } catch (err: any) {
    console.error('[Cron/Push] send failed:', err?.message || err);
    return NextResponse.json({ ok: false, error: err?.message || 'send failed' }, { status: 500 });
  }
}

type Gate = { ready: boolean; reason: string };

/** 발송 관문 — 예전 순서·조건 그대로(드라이런이 상태를 보여 줄 수 있게 함수로 뺐을 뿐) */
async function checkReady(type: 'morning' | 'closing', todayET: string): Promise<Gate> {
  if (type === 'morning') {
    // [2026-11-26 추수감사절 점검] EC2 워커는 주말만 건너뛰고 휴장일에도 08:00 ET 브리핑을 만든다 →
    // 휴장일 아침에 «장 전 브리핑» 푸시가 전날 마감 요약(어제 마감 푸시와 같은 내용)으로 나갔을 것. 마감 푸시와 같은 달력 관문.
    const holiday = closingPushHolidayReason(todayET);
    if (holiday) {
      console.warn(`[Cron/Push] ${todayET} is not a trading day (market calendar) — skipping morning push`);
      return { ready: false, reason: holiday };
    }
    // Morning brief is generated ~08:00 ET by the EC2 worker (guardian/briefing/generate),
    // which stamps guardian:morning_briefing:v3.generatedAt.
    const brief = await getFromCache<{ generatedAt?: string }>('guardian:morning_briefing:v3');
    const genET = brief?.generatedAt
      ? new Date(brief.generatedAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
      : null;
    if (genET !== todayET) {
      console.warn(`[Cron/Push] morning brief not ready (gen=${genET}, today=${todayET}) — skipping`);
      return { ready: false, reason: 'report-not-ready' };
    }
    return { ready: true, reason: 'ready' };
  }
  // [HOLIDAY GUARD] The snapshot/brief crons run on weekday holidays too and can stamp
  // today's markers from stale data — which would push a "closing report" on a day with
  // NO session (e.g. 7/3 observed Independence Day). The market calendar is canonical
  // (lib/push/closingHoliday). [2026-11-05] The old vendor check («a SPY daily bar exists»)
  // failed every EST day at the 22:00 UTC run (17:00 ET — bar not yet published), so the
  // push slipped to 22:20 UTC; see closingHoliday.ts.
  const holiday = closingPushHolidayReason(todayET);
  if (holiday) {
    console.warn(`[Cron/Push] ${todayET} is not a trading day (market calendar) — skipping closing push`);
    return { ready: false, reason: holiday };
  }

  // Closing push requires BOTH signals to be TODAY's, so it only fires once the full
  // report set is genuinely published:
  //  1) all 10 sector snapshots swept — snapshot cron stamps this after cloud_fortress
  //  2) the comprehensive cross-sector brief (CROSS-SECTOR INTELLIGENCE) generated
  // [ROOT-CAUSE FIX] The brief has TWO producers writing DIFFERENT keys: the EC2/Lambda
  // pipeline writes v3 (reliable — what the app's GET actually serves first) and the
  // Vercel POST self-generator writes v4 (often dies on the 60s limit). Gating on v4
  // alone meant the closing push NEVER fired even though the report was live in the
  // app. Check the same chain the app serves: v4 → v3 → v2.
  const ready = await getFromCache<string>('push:report-ready:closing');
  if (ready !== todayET) {
    console.warn(`[Cron/Push] closing sectors not ready (marker=${ready}, today=${todayET}) — skipping`);
    return { ready: false, reason: 'sectors-not-ready' };
  }
  const selected = await selectServedBrief((key) => getFromCache<any>(key), [todayET]);
  const brief = selected?.brief;
  const briefET = brief?.generatedAt
    ? new Date(brief.generatedAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    : null;
  if (briefET !== todayET) {
    console.warn(`[Cron/Push] comprehensive brief not ready (gen=${briefET}, today=${todayET}) — skipping`);
    return { ready: false, reason: 'brief-not-ready' };
  }
  return { ready: true, reason: 'ready' };
}

const STATIC_LINES = (reason: string): Record<PushLocale, AiLineResult> =>
  Object.fromEntries(PUSH_LOCALES.map((l) => [l, { line: null, reason }])) as Record<PushLocale, AiLineResult>;

/** 본문 AI 한 줄(ko/en/ja) — 읽기 실패·예외는 전부 정적 문구(발송을 막지 않는다) */
async function composeLines(type: 'morning' | 'closing', date: string): Promise<Record<PushLocale, AiLineResult>> {
  try {
    if (type === 'morning') {
      const recs = await Promise.all(PUSH_LOCALES.map((l) => getFromCache<MorningBriefRecord>(`guardian:morning_briefing:v3:${l}`)));
      return morningAiLines({ ko: recs[0], en: recs[1], ja: recs[2] });
    }
    // 앱 Intel 화면이 실제로 보여 주는 판(v4 가드 통과 → v3 → v2)과 같은 것을 고른다
    const sel = await selectServedBrief((key) => getFromCache<any>(key), [date]);
    const lines = closingAiLines(sel?.brief, sel?.date ?? null, date, Number(date.slice(0, 4)) || etToday().year);
    // 시장 전체의 이유가 확인된 날에는 숫자만 있는 문장 대신 «S&P 500 등락 + 이유»를 보낸다. 읽지 못하면 위 문장 그대로
    const why = sel?.date === date ? await marketWhyLines(date, sel.brief?.structured?.marketOverview?.summary?.en).catch(() => null) : null;
    if (why) for (const l of PUSH_LOCALES) lines[l] = { line: why[l], reason: 'market-why' };
    return lines;
  } catch (e: any) {
    console.warn(`[Cron/Push] AI line compose failed — static body: ${e?.message || e}`);
    return STATIC_LINES('error');
  }
}

async function marketWhyLines(date: string, summaryEn: unknown) {
  const read = Promise.all([getFromCache<unknown>(MARKET_WHY_PUSH_SWITCH), getFromCache<MarketWhyDoc>(marketWhyKey(date))]);
  const [on, doc] = await Promise.race([read, new Promise<[null, null]>(done => setTimeout(() => done([null, null]), 1500))]);
  return on === 1 || on === '1' ? marketPushLines(doc, date, Date.now(), summaryEn) : null;
}

/** push:stats:{type}:{ET날짜} — 발송 결과 + 본문 판정(60일). 실패해도 발송 결과에는 영향 없음 */
async function writeStats(type: 'morning' | 'closing', day: string, stats: PushSendStats, lines: Record<PushLocale, AiLineResult>) {
  try {
    const body = Object.fromEntries(PUSH_LOCALES.map((l) => [l, {
      ai: !!lines[l].line,
      reason: lines[l].reason,
      text: lines[l].line ?? PUSH_CONTENT[type][l].body,
    }]));
    await setInCache(`push:stats:${type}:${day}`, { ...stats, day, body }, 60 * 60 * 24 * 60);
  } catch (e: any) {
    console.warn(`[Cron/Push] stats write failed: ${e?.message || e}`);
  }
}
