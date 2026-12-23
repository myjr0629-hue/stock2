// ============================================================================
// Undercurrent (spin-off prototype) — ticker lookup: news × money for ONE ticker
// ----------------------------------------------------------------------------
// PROTOTYPE, ISOLATED. GET /api/undercurrent/ticker?t=NVDA&locale=ko
// Returns: the ticker's money snapshot + an AI "tickerRead" (what the money is
// doing on this name right now, plain language) + its recent news as cards
// (same shape as the feed). Redis-cached per ticker+locale (10 min).
// ============================================================================

import { NextResponse, after } from 'next/server';
import { fetchMassive } from '@/services/massiveClient';
import { inputDigest } from '@/lib/ai/generation';
import { calendarKey } from '@/lib/marketBackdrop';
import { pacingKnobs, BASELINE_KNOBS } from '@/lib/ai/creditPacing';
import { isFreshTierSkipped } from '@/lib/ai/freshTier';
import { loadAiqFacts } from '@/services/aiqContextService';
import { contextLines, withReach, AIQ_DISCIPLINE_SHORT } from '@/lib/ai/aiqContext';
import { sanitizeFieldsAiq } from '@/lib/ai/aiqGuard';
import { bumpUcSrc } from '@/lib/ai/ucSource';
import { getFromCache } from '@/services/redisClient';
import { peekEodCloseRow } from '@/services/intrinioClient';
import { isFlowTicker } from '@/lib/seo/flowTicker';
import { ucMoneyAtExit } from '@/lib/seo/ucMoneyExit';
import { peekStructureLevelsDetailed } from '@/services/structureService';
import { etLastClosedSessionDate, etDateOf, cashSessionPhaseAt } from '@/lib/marketCalendar';
import {
  reconcileOptionMoney, normLocale, isSpam, fetchMoney, hasRealMoney, buildSystem, tickerStoryPayload,
  invokeJSON, ucCardsGate, cleanImage, enforceLanguage, enforceAmounts, enforceLean, factSentence, serveSWR, type NewsItem,
} from '../shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TTL_SEC = BASELINE_KNOBS.ucTickerFreshSec;   // 기본 10분 — 실제 수명은 페이싱 조절기가 정한다(5~30분)
const MAX_STORIES = 5;

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const loc = normLocale(searchParams.get('locale'));
  const ticker = (searchParams.get('t') || '').trim().toUpperCase();

  // «NULL» = 자바스크립트 null 이 글자로 붙은 것 — 형식은 통과하지만 티커가 아니다. 뉴스·자금 원천을 부르기 전에 막는다
  //   (2026-09-30 21:14 KST~ t=null 호출이 3시간에 503 166건 — 매번 원천 2곳 호출·FMP 429 후보. TRUE·NAN 은 실제 티커라 막지 않는다)
  if (!isFlowTicker(ticker)) {
    return NextResponse.json({ success: false, error: 'invalid ticker' }, { status: 400 });
  }

  const skipCache = searchParams.get('refresh') === '1';
  // ★2026-10-12 nogen=1 = «저장본만» — 새 AI 생성을 하지 않는다. 웹 종목 페이지가 봇·직접 방문(사람 단서 없음)에 붙인다(lib/seo/ucGenGate).
  //   저장본이 있으면 그대로(낡았으면 _stale), 없으면 404 — 페이지는 FINRA·옵션 레벨 판본만으로 본문을 만든다. 갱신(refresh=1)과는 함께 못 쓴다.
  const cacheOnly = searchParams.get('nogen') === '1' && !skipCache;
  const knobs = await pacingKnobs();   // 400ms 안에 못 읽으면 기본 값
  // ⚠️ money/cards 모양이 바뀌면 **반드시 이 버전을 올린다.** 안 올리면 옛
  //    페이로드가 그대로 나가 새 필드가 «조용히» 빠진다. SWR 이라 stale 도
  //    돌려주므로 더 오래 남는다. (2026-08-31 하루에 세 번 겪었다.)
  //    v5 = 다크풀(FINRA) + 파생지표 필드 추가 2026-08-31
  const cacheKey = `undercurrent:ticker:v6:${ticker}:${loc}`; // v6: money reads name the session day (2026-09-28)

  // SWR: repeat lookups serve cache instantly (stale ok); client triggers refresh=1.
  const generate = async (previous: any) => {
    after(() => bumpUcSrc('gen'));   // 시간별 카운터(전·후 실측) — 응답 뒤에 쓴다
    // 1) this ticker's news + our money data, in parallel
    const [news, money] = await Promise.all([
      fetchMassive(
        '/v2/reference/news',
        { ticker, limit: '15', order: 'desc', sort: 'published_utc' },
        false,
        undefined,
        { cache: 'no-store' as RequestCache },
      ).catch(() => null),
      fetchMoney(origin, ticker),
    ]);

    const items: NewsItem[] = (news?.results || []).filter((n: NewsItem) => !isSpam(n)).slice(0, MAX_STORIES);
    const real = hasRealMoney(money);

    // Nothing to show (no news AND no real money) → THROW so SWR keeps the last good
    // snapshot for this ticker rather than caching a barren one over it for 6h.
    if (items.length === 0 && !real) throw new Error('no ticker data');

    // 2) AI: overall tickerRead + per-story cards (single call)
    const stories = items.map((item) => {
      const ins = (item.insights || []).find((x) => x.ticker === ticker);
      return {
        ticker,
        title: item.title,
        description: item.description,
        newsSentiment: ins?.sentiment,
        money,
      };
    });

    let tickerRead: string | null = null;
    let aiCards: any[] = [];
    // ★2026-10-12 aiq55 — 기준 시각이 붙은 새 사실(옵션이 반영한 변동폭·13F·랭킹·옵션 레벨 기준일) + FINRA 장외 비중의 날짜 문구.
    //   끄기: Redis aiq55:off (재배포 없이) → facts 가 null 이라 아래 프롬프트가 예전과 한 글자도 다르지 않다.
    const facts = real ? withReach(await loadAiqFacts(ticker, { origin, offEx: money, withHolders: true, withRanks: true }).catch(() => null), money.price) : null;
    const newLines = facts ? contextLines(facts, loc) : [];
    let groundText = '';
    let inputId: string | undefined;
    if (stories.length > 0 || real) {
      const tickerReadSpec = newLines.length
        ? `2-3 plain sentences in the order FACT → MEANING → WATCH, grounded only in the money numbers and the NEW DATA LINES (honest if mixed/weak). The FACT sentence carries its as-of date; WATCH is one observable level or date written as a state, never a prediction. Do not mention what is missing.`
        : `1-2 plain sentences summarizing what the MONEY signals show for ${ticker} RIGHT NOW (grounded only in the money numbers; honest if mixed/weak).`;
      const payload = tickerStoryPayload(stories, money, loc);
      const user = `Return ${real ? `{"tickerRead": "...", "cards":[...]}.\n- "tickerRead": ${tickerReadSpec}` : '{"cards":[...]}.'}
- "cards": one per story IN ORDER (may be empty array if no stories):
{
 "plainTitle": "<short accessible rewrite of the headline>",
 "whyItMatters": "<one plain sentence why an ordinary person should care>",
 "moneyRead": "<one plain sentence: this story vs the money signals>",
 "moneyMood": "bullish|cautious|neutral",
 "divergence": true|false,
 "tag": "<1-2 word theme>"
}

MONEY (current, for ${ticker}, applies to every story): ${payload.money}
${newLines.length ? `\nNEW DATA LINES (verified source data — each line carries its own as-of date; use these lines for the figures they hold):\n${newLines.map((l) => `- ${l}`).join('\n')}\n` : ''}
STORIES:
${payload.stories}`;
      const system = buildSystem(loc) + (newLines.length ? `\n\n${AIQ_DISCIPLINE_SHORT}` : '');
      inputId = inputDigest(calendarKey(Date.now()), system, user, items.map(i => [i.article_url, i.published_utc, i.publisher?.name, i.image_url]));
      if (previous?._inputId === inputId && previous.success && (!real || previous.tickerRead)
          && Array.isArray(previous.cards) && previous.cards.length === stories.length
          && previous.cards.every((c: any) => c?.plainTitle && c.whyItMatters && (!real || c.moneyRead))) {
        return { ...previous, money };
      }
      groundText = user;   // 근거 입력 = 데이터(MONEY·새 사실·이야기). system 의 문턱 숫자(>1.2 등)는 근거가 아니다
      try {
        const parsed = await invokeJSON(system, user, 4096, { purpose: 'UC', locale: loc, validate: ucCardsGate(loc, stories.length) });
        tickerRead = typeof parsed?.tickerRead === 'string' ? parsed.tickerRead : null;
        aiCards = parsed?.cards || [];
      } catch (e) { if (isFreshTierSkipped(e)) throw e; /* keep nulls — page still renders raw signals */ }
    }

    const cards = items.map((item, i) => {
      const a = aiCards[i] || {};
      return {
        ticker,
        tag: a.tag || null,
        plainTitle: a.plainTitle || item.title,
        whyItMatters: a.whyItMatters || null,
        moneyRead: real ? a.moneyRead || null : null,
        moneyMood: real ? a.moneyMood || 'neutral' : 'neutral',
        divergence: real ? Boolean(a.divergence) : false,
        hasMoneyData: real,
        money,
        newsSentiment: stories[i]?.newsSentiment || null,
        image: cleanImage(item.image_url),
        source: item.publisher?.name || null,
        url: item.article_url || null,
        publishedAt: item.published_utc || null,
      };
    });

    // language guard — the model can leave headlines (and rarely the read) in English
    const trBox: Record<string, any> = { tickerRead };
    // ★aiq55 새 사실 문장의 근거 숫자 대조 — 입력에 없는 숫자가 든 문장만 뺀다. 빼고 나면 못 쓰는 칸은 코드가 만든 사실 문장으로(moneyRead·tickerRead) 또는 비움(whyItMatters).
    if (facts) {
      const sTr = sanitizeFieldsAiq(trBox, ['tickerRead'], loc, groundText, { forecast: true });
      if (sTr.unusable.length) trBox.tickerRead = factSentence(loc, money);
      let cut = sTr.removed, miss = sTr.asOfMissing.length;
      for (const c of cards) {
        const sc = sanitizeFieldsAiq(c as any, ['moneyRead', 'whyItMatters'], loc, groundText, { forecast: true });
        cut += sc.removed; miss += sc.asOfMissing.length;
        if (sc.unusable.includes('moneyRead')) (c as any).moneyRead = factSentence(loc, money);
        if (sc.unusable.includes('whyItMatters')) (c as any).whyItMatters = null;
      }
      if (cut || miss) console.warn(`[UC ticker] ${ticker} ${loc}: aiq55 근거 불일치 문장 ${cut}개 제거 · 기준 시각 없는 칸 ${miss}`);
    }
    await enforceLanguage(loc, [...cards, trBox], ['plainTitle', 'whyItMatters', 'moneyRead', 'tag', 'tickerRead']);
    // 금액 자릿수 — 3.3B 를 «330억»으로 옮기는 10배 오류(shared.enforceAmounts 주석)
    const amtFixed = enforceAmounts(loc, cards, {
      sourceOf: (i) => ({ title: stories[i]?.title || '', summary: stories[i]?.description || '' }),
      extra: { box: trBox, field: 'tickerRead', money },
    });
    if (amtFixed) console.warn(`[UC ticker] ${ticker} ${loc}: 금액 자릿수 불일치 ${amtFixed}칸 교체`);
    const leanFixed = enforceLean(loc, cards, { sourceOf: (i) => ({ title: stories[i]?.title || '' }), extra: { box: trBox, field: 'tickerRead', money } });
    if (leanFixed) console.warn(`[UC ticker] ${ticker} ${loc}: 방향 모순·깨진 글자 ${leanFixed}칸 교체`);
    tickerRead = trBox.tickerRead;

    return {
      success: true,
      locale: loc,
      ticker,
      money,
      hasMoneyData: real,
      tickerRead: real ? tickerRead : null,
      _inputId: inputId,
      count: cards.length,
      cards,
    };
  };

  try {
    let res: { body: any; stale: boolean } | null;
    if (cacheOnly) {
      const cached = await getFromCache<any>(cacheKey).catch(() => null);
      after(() => bumpUcSrc(cached ? 'nogen_hit' : 'nogen_miss'));
      if (!cached) return NextResponse.json({ success: false, error: 'no_copy' }, { status: 404 });
      const ageSec = (Date.now() - Date.parse(String(cached.generatedAt || ''))) / 1000;
      res = { body: cached, stale: !Number.isFinite(ageSec) || ageSec >= knobs.ucTickerFreshSec };
    } else {
      res = await serveSWR({ key: cacheKey, freshSec: knobs.ucTickerFreshSec, baselineFreshSec: TTL_SEC, refresh: skipCache, generate, extra: searchParams.get('pace') === '1' });
    }
    if (!res) return NextResponse.json({ success: false, error: 'unavailable' }, { status: 503 });
    const out: any = { ...res.body, _cached: true, _stale: res.stale };
    delete out._inputId;
    // 사본(만든 순간의 값)이 12시간 묵어도 그대로 나갔다(10/13 NVDA 월요일 09:35 ET 값 — 가격 229.28(실제 종가 226.32)·MU 풋플로어 1000(구조 800)).
    //   나가는 문에서 마지막 정규장 종가(적재된 EOD 행)와 저장된 구조 판본(계산 없음)으로 바로잡는다 — src/lib/seo/ucMoneyExit.ts
    if (out.money) {
      try {
        const [eod, sv] = await Promise.all([
          peekEodCloseRow(ticker).catch(() => null),
          peekStructureLevelsDetailed([ticker], [], undefined, { refresh: false }).catch(() => null),
        ]);
        // 만기·세션 판정은 조회가 «끝난» 시각으로 — 15:59:59 시작·16:00:01 완료면 지난 만기 레벨이 나갔다(관문 10171048).
        const nowMs = Date.now();
        out.money = ucMoneyAtExit(out.money, {
          generatedAt: out.generatedAt, lastClosed: etLastClosedSessionDate(nowMs), now: nowMs, todayET: etDateOf(nowMs),
          regularNow: cashSessionPhaseAt(nowMs) === 'regular',
          eod: eod ? { date: eod.date, close: eod.close } : null, levels: sv?.levels.get(ticker) ?? null,
        });
      } catch { /* 바로잡지 못하면 사본 그대로 — 응답을 막지 않는다 */ }
    }
    const summary = { ...out, ticker };
    await reconcileOptionMoney(loc, out.cards ?? [], summary);
    out.money = summary.money; out.tickerRead = summary.tickerRead;
    // Validate prose only after EOD/structure/options have reached their final values.
    if (Array.isArray(out.cards)) {
      enforceAmounts(loc, out.cards, { extra: { box: out, field: 'tickerRead', money: out.money ?? null } });
      enforceLean(loc, out.cards, { extra: { box: out, field: 'tickerRead', money: out.money ?? null } });
    }
    return NextResponse.json(out);
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'failed' }, { status: 500 });
  }
}
