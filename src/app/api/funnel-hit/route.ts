import { earnGate, EARN_SRC, NEWBIE_D2_SRC } from '@/lib/app/earnPush';
import { readGateKey } from '@/services/gateConfigRead';
import { reportDate } from '@/lib/app/reportLink';
import { NextRequest, NextResponse, after } from 'next/server';
import { getAuthoritativeCache, setAuthoritativeCache, getFromCache, setInCache } from '@/services/redisClient';
import { clickDevice } from '@/lib/marketing/clickHuman';
import { PREVIEW_BOT_RE } from '@/lib/marketing/linkPreview';
import {
  EXISTING_GATE_DIAGNOSTICS, isSandboxStage, TRIAL_ROUTES, TRIAL_DROPS, isPlayRetryStage, validGateAsk, validPlayRetry, reverse24Metric, day0OpenRoute, NEWBIE_RANK_SRCS, NEWBIE_D2_SRCS, purchaseDetail, playNoticeArm, cancelCountry, isAndroidLegalEvent, isLegalTimeBucket, isPrepaidHiddenReason, isPrepaidSkipReason, isFirstAction, isFunnelStage, isFunnelSrc, isFunnelPlatform, normalizeVersion, normalizeCode, gateOfferAtOpen, gateFunnelDetail, notifMystockDetail, funnelNs, funnelKeys, etDay,
} from '@/lib/app/funnelSchema';

// ============================================================================
// /api/funnel-hit — 구독 퍼널 비콘 (2026-09-30, 브랜치 growth/funnel-metrics)
// ----------------------------------------------------------------------------
//   클라이언트: src/lib/app/funnel.ts 가 navigator.sendBeacon 으로 POST(본문 없음, 값은 쿼리).
//   ?st=<단계>&s=<출처>&p=<플랫폼>&v=<앱 버전>[&c=<오류 코드>]  — 전부 닫힌 목록(funnelSchema.ts), 모르면 버린다.
//
// ★ 저장: EC2 레디스 전용(fx:·fxp: 는 복제 정책 밖) — Upstash 명령 0. 하루 합계 숫자만, 45일 보존.
// ★ 싣지 않는 것: IP·기기 식별자·사용자 ID. 헤더 원문은 저장하지 않는다. 안드 법적 고지는 국가 구간별 하루 합계만 센다.
// ★ 프리뷰·로컬은 fxp: 로 쓴다(운영과 같은 레디스 — 운영 숫자를 오염시키지 않게).
// ★ native_open은 버전표 저장 뒤 수신을 확인한다. 나머지 응답은 항상 204 — 집계가 실패해도 화면·결제에 아무 영향이 없다(쓰기는 응답 뒤 after()).
// 패턴 출처: feat/share-loop 의 /api/share-hit(같은 방식·같은 보존 기간).
// ============================================================================

const TTL = 60 * 60 * 24 * 45;
// Keep the shared link-preview rules intact; this additional filter applies only to funnel counts.
// "bot" only as a crawler token ("Googlebot/2.1", "bot;") — real phone models such as
// "CUBOT P80" or "HUAWEI BOT-L21" must stay counted.
// ★ 2026-11-20: 우리 자체 점검기(scripts/integrity/screenprobe.js «signum-integrity-probe», check-ext-transition «signum-ext-check»,
//   aso-thin-door «signumhq-aso-probe» 등)는 UA 끝에 signum-…-probe/check/watch 를 붙인 채 /ko/app-view 를 분 단위로 열어
//   web 법적 고지 «노출 447 → 마침 0»(ET 11/18~20)을 만들었다. 사람 유입이 아니므로 세지 않는다.
const AUTOMATED_UA_RE = /bot\/|\bbot\b(?!-)|crawler|spider|headless|lighthouse|playwright|puppeteer|signum(?:hq)?-[a-z-]*(?:probe|check|watch)\b/i;

async function bump(key: string): Promise<void> {
  const cur = (await getFromCache<number>(key)) || 0;
  await setInCache(key, cur + 1, TTL);
}

/** 한 키에 모은 분해표({"a|b|c": n})에 1 을 더한다. 필드 수 상한 — 이상한 값이 쌓여도 키가 무한히 커지지 않게. */
async function bumpField(key: string, field: string): Promise<void> {
  const cur = await getFromCache<Record<string, number>>(key);
  const next: Record<string, number> = cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...cur } : {};
  if (!(field in next) && Object.keys(next).length >= 400) return;
  next[field] = (Number(next[field]) || 0) + 1;
  await setInCache(key, next, TTL);
}

// 동적 채널은 닫힌 화면 출처(s)와 분리한다. 하루 표의 필드로만 저장한다.
function playTags(q: URLSearchParams): string | null {
  const tag = (name: string) => {
    const values = q.getAll(name);
    return values.length === 1 && /^[a-zA-Z0-9_-]{1,64}$/.test(values[0]) ? values[0] : '';
  };
  const src = tag('src');
  return src ? src + '|' + tag('campaign') : null;
}

// 조회 장애로 하루치 전체가 초기화되지 않게 엄격 읽기만 허용한다.
function recordInstall(key: string, field: string) {
  after(async () => {
    try {
      const { ok, value } = await getAuthoritativeCache<Record<string, number>>(key);
      if (!ok || (value && !Object.hasOwn(value, field) && Object.keys(value).length >= 400)) return;
      await setAuthoritativeCache(key, { ...value, [field]: (Number(value?.[field]) || 0) + 1 }, TTL);
    } catch { /* 수신 확인·결제와 분리 */ }
  });
}

/** 다른 사이트가 우리 숫자를 부풀리지 못하게 — 오리진이 있으면 우리 것이어야 한다(없으면 네이티브·구형 허용). */
function originOk(req: NextRequest): boolean {
  const o = req.headers.get('origin');
  if (!o || o === 'null') return true;
  try {
    const h = new URL(o).hostname;
    return h === 'signumhq.com' || h.endsWith('.signumhq.com') || h.endsWith('.vercel.app') || h === 'localhost'
      || o.startsWith('capacitor://') || o.startsWith('ionic://');
  } catch { return false; }
}

export async function POST(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = q.get('st');
  const s = q.get('s');
  const p = q.get('p');
  const ua = req.headers.get('user-agent') || '';
  if (isFunnelStage(st) && isFunnelSrc(s) && isFunnelPlatform(p) && !PREVIEW_BOT_RE.test(ua) && !AUTOMATED_UA_RE.test(ua) && originOk(req)) {
    if (st === 'hg_all_diag' && (p === 'web' || !EXISTING_GATE_DIAGNOSTICS.some(src => src === s)))
      return new NextResponse(null, { status: 204 });
    if (st === 'trial_start_route' && (p === 'web' || !TRIAL_ROUTES.some(route => route === s)))
      return new NextResponse(null, { status: 204 });
    if (st === 'trial_start_drop' && (p === 'web' || !TRIAL_DROPS.some(drop => drop === s)))
      return new NextResponse(null, { status: 204 });
    if (st === 'gate_ask_show' || st === 'gate_ask_pick') {
      // 자기 키만 센다 — 결제 비콘과 같은 버전표를 동시에 덮지 않게.
      if (validGateAsk(st, s, p)) after(async () => {
        try { await bump(funnelKeys(funnelNs(process.env.VERCEL_ENV), etDay(), st, s, p).main); } catch { /* 집계 보조 */ }
      });
      return new NextResponse(null, { status: 204 });
    }
    const action = st === 'first_act' ? q.get('act') : null;
    if (st === 'first_act' && !isFirstAction(action)) return new NextResponse(null, { status: 204 });
    const gate = gateFunnelDetail(st, s, q.get('locale'), q.get('variant'), q.get('rcpt'));
    if (st === 'gate_value_shown' && !gate) return new NextResponse(null, { status: 204 });
    const v = normalizeVersion(q.get('v'));
    const c = q.get('c') ? normalizeCode(q.get('c'), st) : null;
    // cancel_country trails its buy_cancel by ≤1.5s: lag (client-measured, clock-skew free) puts it
    // on the same ET day as the cancel across midnight.
    const lag = st === 'cancel_country' ? Math.min(5000, Math.max(0, Math.round(Number(q.get('lag')) || 0))) : 0;
    const now = Date.now();
    const today = etDay(new Date(now - lag));
    const return2 = st === 'return2_enrolled' || st === 'return2_open_72h';
    const day = return2 ? reportDate(q.get('cohort')) : today;
    // Bound client-supplied cohort keys. A beacon can arrive just after ET midnight.
    const maxAge = (st === 'return2_open_72h' ? 72 * 3600_000 : 0) + 5 * 60_000;
    if (!day || (return2 && (s !== 'app' || p === 'web' || day > today || day < etDay(new Date(now - maxAge)))))
      return new NextResponse(null, { status: 204 });
    const ns = funnelNs(process.env.VERCEL_ENV);
    const k = funnelKeys(ns, day, st, s, p);
    if (st === 'hg_offer_at_open') {
      const offer = gateOfferAtOpen(s, p, q.get('locale'), q.get('variant'), q.get('phase'), q.get('plan'), q.get('trial'));
      // 열림·버전·코드 합계와 분리한다. 정규/S1과 상품별로 하루 최대 27개 고정 조합.
      if (offer) after(async () => {
        try {
          // 다른 퍼널 집계와 같은 get/set(EC2 프록시에 INCR 없음) — 동시 이벤트는 과소 집계될 수 있다.
          await bumpField(`${k.main}:${offer.phase}:${offer.plan}`, `${offer.locale}|${offer.variant}|${offer.trial}`);
        } catch { /* 진단 집계 실패 */ }
      });
      return new NextResponse(null, { status: 204 });
    }
    if (st === 'play_trial') {
      const tags = playTags(q);
      if (s === 'app' && p === 'android' && v !== 'na' && tags) {
        recordInstall(`${ns}:install:trial:android:${day}`, tags);
      }
      return new NextResponse(null, { status: 204 });
    }
    if (st === 'native_open') {
      if (s !== 'app' || p !== 'android' || v === 'na') return new NextResponse(null, { status: 204 });
      // This one daily table is both the count and the version breakdown. Old servers
      // also return 204 for unknown stages, so only a confirmed write gets the receipt.
      const key = `${k.main}:v`;
      try {
        const { ok, value } = await getAuthoritativeCache<Record<string, number>>(key);
        if (ok && (!value || Object.hasOwn(value, v) || Object.keys(value).length < 400) &&
          await setAuthoritativeCache(key, { ...value, [v]: (Number(value?.[v]) || 0) + 1 }, TTL)) {
          // 국가별 첫 실행(광고 캠페인 국가와 대조용) — 응답 뒤, 실패해도 수신 확인에는 영향 없음.
          const tags = playTags(q);
          if (tags) recordInstall(`${ns}:install:open:android:${day}`, tags);
          const cc = req.headers.get('x-vercel-ip-country');
          const bucket = cancelCountry(cc && /^[A-Z]{2}$/.test(cc) ? cc : null);
          after(async () => { try { await bump(`${k.main}:country:${bucket}`); } catch { /* 집계 보조 */ } });
          return new NextResponse(null, { status: 204, headers: { 'X-Signum-Native-Open': '1', 'Cache-Control': 'no-store' } });
        }
      } catch { /* Leave the event pending on the device. */ }
      return new NextResponse(null, { status: 503 });
    }
    const reason = q.get('reason');
    const retry = isPlayRetryStage(st);
    if (retry && !validPlayRetry(st, s, p, reason)) return new NextResponse(null, { status: 204 });
    if (st === 'prepaid_skip' && (p !== 'android' || !isPrepaidSkipReason(reason))) return new NextResponse(null, { status: 204 });
    if (st === 'cancel_country' && p !== 'android') return new NextResponse(null, { status: 204 });
    const mystock = notifMystockDetail(st, s, q.get('mystock'));
    const route = day0OpenRoute(st, s, q.get('route'));
    let breakdown = route ? `${k.main}:route:${route}` : undefined;
    if (mystock !== null) breakdown = `${k.main}:mystock:${mystock}`;
    // The country arrives as its own event so the existing buy_cancel beacon is never delayed.
    if (st === 'cancel_country') breakdown = `${ns}:buy_cancel:android:${day}:country:${cancelCountry(q.get('country'))}`;
    if ((retry && st !== 'retry_show') || st === 'prepaid_skip' || (p === 'android' && st === 'prepaid_hidden_mismatch' && isPrepaidHiddenReason(reason))) {
      breakdown = `${ns}:${st}:android:${day}:reason:${reason}`;
    }
    let legalTime: string | undefined;
    if (isAndroidLegalEvent(st, s, p)) {
      const country = req.headers.get('x-vercel-ip-country');
      const bucket = cancelCountry(country && /^[A-Z]{2}$/.test(country) ? country : null);
      breakdown = `${k.main}:country:${bucket}`;
      const elapsed = q.get('elapsed');
      if (st !== 'onb_show' && isLegalTimeBucket(elapsed)) legalTime = `${k.main}:elapsed:${elapsed}`;
    }
    // ★12/18 첫 만짐(onb_tap)도 국가별로 — 광고 국가별 «화면을 한 번도 안 만진 설치» 비율. 시간 버킷은 받지 않는다.
    if (st === 'onb_tap' && s === 'onb_legal' && p === 'android') {
      const country = req.headers.get('x-vercel-ip-country');
      breakdown = `${k.main}:country:${cancelCountry(country && /^[A-Z]{2}$/.test(country) ? country : null)}`;
    }
    // iOS는 신규 표식, 웹은 법적 고지 노출에서 재노출을 뺀 근사치. 국가는 요청 헤더에서만 읽는다.
    const countryEvent = p === 'ios' && st === 'fr_judge' && s === 'hg_mark' ? 'open'
      : p === 'ios' && st === 'trial_start_route' ? 'trial'
      : p === 'web' && st === 'onb_show' && s === 'onb_legal' ? 'open'
      : p === 'web' && st === 'onb_show' && s === 'onb_lrep' ? 'repeat' : null;
    const country = req.headers.get('x-vercel-ip-country');
    if (countryEvent && country && /^[A-Z]{2}$/.test(country) && (p !== 'web' || clickDevice(ua) === 'desktop')) {
      recordInstall(`${ns}:install:${countryEvent}:${p}:${day}`, country);
    }
    const reverse = reverse24Metric(st, s, p, q.get('r24'), q.get('moment'));
    const arm = playNoticeArm(st, s, p, q.get('arm'));
    const buy = purchaseDetail(st, p, q.get('plan'), q.get('trial'), q.get('currency'), q.get('locale'));
    after(async () => {
      try {
        if (st === 'open' && p !== 'web' && q.get('remind_line') === '1') {
          await bump(`${k.main}:remind_line:1`);
          return;
        }
        // 실험 노출은 비동기 스위치 확인 뒤 도착한다. 기존 open·버전 합계는 원래 비콘만 센다.
        if (st === 'open' && q.has('arm')) {
          if (arm) await bump(`${ns}:playnotice:${st}:${arm}:${day}`);
          return;
        }
        if (st === 'hg_all_diag') {
          await bump(k.main);
          return;
        }
        // 기존 관문 CTA 상태는 단독 집계만 한다. 결제 비콘과 버전표를 동시에 덮지 않는다.
        if (st.startsWith('hg_cta_')) {
          if (s === 'hard_gate_all' && p === 'android') await bump(k.main);
          return;
        }
        if (return2) {
          const on = await readGateKey('return-2nd-launch-metrics:on');
          if (on === 1 || on === '1') await bump(k.main);
          return;
        }
        await bump(k.main);
        // 원래 관문 출처·버전 합계를 보존하고, 푸시 경유분만 별도로 센다.
        if (p !== 'web' && q.get('via') === EARN_SRC && earnGate(s, st))
          await bump(funnelKeys(ns, day, st, EARN_SRC, p).main);
        if (p !== 'web' && q.get('via') === NEWBIE_D2_SRC && earnGate(s, st))
          await bump(funnelKeys(ns, day, st, NEWBIE_D2_SRC, p).main);
        if (p !== 'web' && st === 'push_open' && s === 'push_weekly' && q.get('w') === '1')
          await bump(`${k.main}:ahead`);
        if (ns === 'fx' && p !== 'web' && st === 'push_open' && s === EARN_SRC) {
          const locale = q.get('locale');
          // 넓힌 실적 전날 푸시(data.w=1) 탭은 별도 통계 키·push_open 세부(:wide)로 나눈다.
          const wide = q.get('w') === '1';
          if (wide) await bump(`${k.main}:wide`);
          if (locale === 'ko' || locale === 'en' || locale === 'ja') {
            try {
              const [{ Redis }, { saveCampaignStats }] = await Promise.all([import('@upstash/redis'), import('@/lib/push/campaignStats')]);
              await saveCampaignStats(Redis.fromEnv(), `push:stats:${wide ? 'earn-wide' : 'earn'}:${day}`, locale, { sent: 0, fail: 0, tap: 1 });
            } catch { /* 퍼널 집계는 계속한다 */ }
          }
        }
        if (reverse) {
          const key = `${ns}:reverse24:${reverse.arm}:${p}:${day}:${reverse.metric}`;
          await bump(key);
          if (reverse.route) await bump(key + ':' + reverse.route);
        }
        if (st === 'push_open' && (s === 'push_morning_mine' || s === 'push_morning_control'))
          await bump(funnelKeys(ns, day, st, 'push_morning', p).main);
        if (st === 'push_open' && (s === 'push_closing_why' || s === 'push_closing_control'))
          await bump(funnelKeys(ns, day, st, 'push_closing', p).main);
        if (st === 'push_open' && NEWBIE_RANK_SRCS.some(src => src === s))
          await bump(funnelKeys(ns, day, st, 'push_newbie_d1', p).main);
        if (st === 'push_open' && NEWBIE_D2_SRCS.some(src => src === s))
          await bump(funnelKeys(ns, day, st, NEWBIE_D2_SRC, p).main);
        if (breakdown) await bump(breakdown);
        if (legalTime) await bump(legalTime);
        if (action) await bump(`${k.main}:act:${action}`);
        if (gate) await bump(`${k.main}:gate:${gate.locale}:${gate.variant}`);
        if (gate?.rcpt) await bump(`${k.main}:rcpt:1`);
        // cancel_country and prepaid_skip fire right next to a buy_cancel of the same tap: they must not
        // rewrite the shared version/code tables (a concurrent read-modify-write would drop the cancel's
        // entry). Their counts live in their own keys. Note: like every funnel counter here, the keys are
        // plain get/set (EC2 proxy has no INCR) — simultaneous hits on one key can undercount.
        // ★12/11 관문 단계 소요(hg_ms_*)는 자기 키로만 — 같은 버전표를 결제 비콘과 동시에 덮지 않게.
        if (!retry && st !== 'trial_start_route' && st !== 'trial_start_drop' && st !== 'cancel_country' && st !== 'prepaid_skip' && st !== 'hg_ios_trial' && st !== 'hg_ios_plain' && !s.startsWith('hg_ms_')) {
          await bumpField(k.ver, `${st}|${p}|${v}`);
          if (c) await bumpField(k.code, `${st}|${p}|${c}`);
        }
        if (arm) await bump(`${ns}:playnotice:${st}:${arm}:${day}`);
        // 시험 결제도 본표에는 그대로 있다 — 포함분을 출처별로 따로 적어 판독 때 뺄 수 있게.
        if (p !== 'web' && q.get('sb') === '1' && isSandboxStage(st)) await bumpField(`${ns}:sandbox:${st}:${p}:${day}`, s);
        if (st === 'fr_judge' && s === 'hg_mark' && p === 'android') await bumpField(`${k.main}:v`, v);
        // 플랜별 키 — 동시에 다른 플랜 결과가 와도 서로 덮지 않게(관문 12102003 ③)
        if (buy) await bumpField(`${ns}:${st}:${p}:${day}:purchase:${buy.plan}`, `${buy.trial}|${buy.currency}|${buy.locale}`);
      } catch { /* 집계 실패는 삼킨다 */ }
    });
  }
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
