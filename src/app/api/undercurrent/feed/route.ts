// ============================================================================
// Undercurrent (spin-off prototype) — news × money feed  [v4]
// ----------------------------------------------------------------------------
// PROTOTYPE, ISOLATED (touches no existing SIGNUM code). news → per-ticker
// money overlay → Bedrock compares news tone vs money → plain-language cards +
// divergence + feed pulse. v4: Redis-cached per locale (instant loads while
// browsing; Bedrock at most once per TTL) + more stories (12, max 16).
// GET /api/undercurrent/feed?locale=ko[&limit=12][&refresh=1]
// ============================================================================

import { NextResponse } from 'next/server';
import { getFromCache, mgetFromCache, setInCache } from '@/services/redisClient';
import {
  reconcileOptionMoney, normLocale, buildSystem, storyPayload, invokeJSON, ucCardsGate, enforceLanguage, enforceAmounts, enforceLean, serveSWR,
} from '../shared';
import { getFreshCore } from '../feedCore';
import { firstVerdict, pulseOf, shareVerdicts } from '../verdict';
import { pacingKnobs, BASELINE_KNOBS } from '@/lib/ai/creditPacing';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ★ [2026-09-09] 15분은 AI 일일 토큰 한도를 태우는 값이었다.
//   뉴스 에디션은 15분마다 다시 쓸 내용이 아니다(«모닝 에디션»이다).
//   40분으로 늘려 강제 재생성을 3분의 1로 줄인다 — 화면은 여전히 당일치다.
const FEED_TTL_SEC = BASELINE_KNOBS.ucFeedFreshSec;   // 기본 40분 — 실제 수명은 페이싱 조절기(lib/ai/creditPacing)가 정한다(5~60분)

const feedKey = (loc: string) => `undercurrent:feed:v9:${loc}`; // v9: money reads name the session day, never «yesterday» (2026-09-28) · v8: flush feeds built from the poisoned empty-money core (2026-07-14)
/** 다른 두 언어의 저장본 카드 — 괴리 판정을 셋이 같게 쓴다(../verdict). 못 읽으면 이 언어 판정만 쓴다. */
const siblingCards = async (loc: string) =>
  (await mgetFromCache<any>(['ko', 'en', 'ja'].filter((l) => l !== loc).map(feedKey)).catch(() => [])).map((b) => b?.cards);

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const loc = normLocale(searchParams.get('locale'));
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '12', 10) || 12, 1), 16);
  const skipCache = searchParams.get('refresh') === '1';
  const knobs = await pacingKnobs();   // 400ms 안에 못 읽으면 기본 값(= 조절기 이전 동작)
  const cacheKey = feedKey(loc);

  // SWR: a normal request never blocks on generation — stale is served instantly and
  // the client triggers a refresh=1 regeneration. Only an empty cache generates inline.
  const generate = async () => {
    // 1+2) locale-independent core: curated news + money overlay, built ONCE and
    // shared across ko/en/ja (see feedCore.ts). A stale core block-refreshes there.
    const core = await getFreshCore(origin, knobs.ucCoreFreshSec);
    const stories = core.stories.slice(0, limit);

    // AI-skip: identical core (same stories, same money numbers) ⇒ the previous
    // localization is still the right output — re-serve it as fresh instead of
    // burning an AI call. Fires on quiet cycles (nights/weekends), never during
    // active markets (prices move ⇒ sig changes).
    const prev = await getFromCache<any>(cacheKey).catch(() => null);
    if (prev?._coreSig && prev._coreSig === core.sig && Array.isArray(prev.cards) && prev.cards.length) {
      return { ...prev }; // serveSWR re-stamps generatedAt
    }

    // 3) AI compares news vs money
    const user = `Return {"cards":[...]} — one card per story IN ORDER:
{
 "plainTitle": "<short accessible rewrite of the headline>",
 "whyItMatters": "<one plain sentence why an ordinary person should care>",
 "moneyRead": "<one plain sentence on what the money signals show>",
 "moneyMood": "bullish|cautious|neutral",
 "divergence": true|false,
 "tag": "<1-2 word theme>"
}

STORIES:
${storyPayload(stories, loc)}`;
    const parsed = await invokeJSON(buildSystem(loc), user, 4096, { purpose: 'UC', locale: loc, validate: ucCardsGate(loc, stories.length) });
    const aiCards: any[] = parsed?.cards || [];

    // 4) merge AI verdicts + core metadata; only trust divergence when money was real
    const cards = stories.map((s, i) => {
      const a = aiCards[i] || {};
      const real = s.hasMoneyData;
      return {
        ticker: s.ticker,
        tag: a.tag || null,
        plainTitle: a.plainTitle || s.title,
        whyItMatters: a.whyItMatters || null,
        moneyRead: real ? a.moneyRead || null : null,
        moneyMood: real ? a.moneyMood || 'neutral' : 'neutral',
        divergence: real ? Boolean(a.divergence) : false,
        hasMoneyData: real,
        money: s.money,
        newsSentiment: s.newsSentiment || null,
        image: s.image,
        source: s.source,
        url: s.url,
        publishedAt: s.publishedAt,
      };
    });

    // 4.2) 같은 이야기·같은 돈의 방향이면 처음 판정을 유지한다 — 문장만 다시 쓴다(../verdict)
    for (const c of cards) c.divergence = c.hasMoneyData && firstVerdict(c, prev?.cards);

    // 4.5) language guard — translate any field the model left in English
    // (titles leak through even with the system rule; body text rarely does)
    await enforceLanguage(loc, cards, ['plainTitle', 'whyItMatters', 'moneyRead', 'tag']);
    // 4.6) 금액 자릿수 — 3.3B 를 «330억»으로 옮기는 10배 오류(shared.enforceAmounts 주석)
    const amtFixed = enforceAmounts(loc, cards, { sourceOf: (i) => ({ title: stories[i]?.title || '', summary: (stories[i] as any)?.description || '' }) });
    if (amtFixed) console.warn(`[UC feed] ${loc}: 금액 자릿수 불일치 ${amtFixed}칸 교체`);
    // 4.7) 방향(풋·콜) 모순·깨진 글자 — 모델이 비율을 거꾸로 읽은 문장은 코드가 만든 사실 문장으로(shared.enforceLean 주석)
    const leanFixed = enforceLean(loc, cards, { sourceOf: (i) => ({ title: stories[i]?.title || '' }) });
    if (leanFixed) console.warn(`[UC feed] ${loc}: 방향 모순·깨진 글자 ${leanFixed}칸 교체`);

    // 5) 저장은 이 언어 AI 의 판정 — 세 언어 공용 판정과 집계(pulse)는 나갈 때 만든다(아래 shareVerdicts)

    // [SCOREBOARD] Persist today's divergence signals so the scoreboard can
    // resolve them at D+3 close ("그때 돈이 맞았나") — the app's trust loop.
    // Deduped by (ticker, ET date) across locales; capped at 200 signals.
    try {
      const judged = cards.map((c) => ({ ...c }));
      shareVerdicts(judged, await siblingCards(loc));
      const divs = judged.filter((c) => c.divergence && c.money?.price);
      if (divs.length) {
        const KEY = 'undercurrent:scoreboard:signals:v1';
        const doc = (await getFromCache<any[]>(KEY)) || [];
        const dateET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
        let changed = false;
        for (const c of divs) {
          if (doc.some((s) => s.ticker === c.ticker && s.dateET === dateET)) continue;
          doc.push({
            ticker: c.ticker, dateET, mood: c.moneyMood,
            newsSentiment: c.newsSentiment || null,
            priceAtSignal: c.money.price, title: c.plainTitle || '',
            resolved: false,
          });
          changed = true;
        }
        if (changed) await setInCache(KEY, doc.slice(-200), 60 * 60 * 24 * 45);
      }
    } catch { /* non-critical */ }

    // _coreSig powers the AI-skip above (never rendered by the client)
    return { success: true, locale: loc, count: cards.length, pulse: pulseOf(cards), cards, _coreSig: core.sig };
  };

  try {
    const res = await serveSWR({ key: cacheKey, freshSec: knobs.ucFeedFreshSec, baselineFreshSec: FEED_TTL_SEC, refresh: skipCache, generate });
    if (!res) return NextResponse.json({ success: false, error: 'unavailable', cards: [] }, { status: 503 });
    const [siblings] = await Promise.all([siblingCards(loc), reconcileOptionMoney(loc, (res.body as any)?.cards ?? [])]);
    // 캐시(최대 24시간·같은 내용 재사용)에서 나가는 카드도 금액을 다시 본다 — AI 호출 없음
    if (Array.isArray((res.body as any)?.cards)) { enforceAmounts(loc, (res.body as any).cards); enforceLean(loc, (res.body as any).cards); }
    const cards = (res.body as any)?.cards;
    if (Array.isArray(cards)) { shareVerdicts(cards, siblings); (res.body as any).pulse = pulseOf(cards); }
    return NextResponse.json({ ...res.body, _cached: true, _stale: res.stale });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'failed', cards: [] }, { status: 500 });
  }
}
