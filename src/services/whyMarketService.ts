import { cache } from 'react';
import { readSessionShocks } from '@/lib/futuresShock/read';
import { sessionAt, tidyText, type Shock } from '@/lib/futuresShock/event';
import { marketDirection, publishable, sectorReason, type MarketReason, type MarketView } from '@/lib/seo/whyMarket';
import { benchmarks, readWhyMarketRows, sectorFunds, whySession } from './whyPageService';
import { MOVE_PUBLIC_SWITCH, moveDay } from './watchlistMovePublic';
import { mgetFromCacheStrict } from './redisClient';
import { MARKET_WHY_SWITCH, marketWhyFits, marketWhyKey, type MarketWhyDoc } from '@/lib/ai/marketMove';

type Source = MarketReason['sources'][number];
function cited(s: Source, at: number) {
  return s.source?.trim() && s.source !== 'not provided' && s.title?.trim() && Date.parse(s.publishedAt) <= at;
}

export function shockReason(events: Shock[], day: string, now: number, direction: 'up' | 'down'): MarketReason | null {
  for (const e of events) {
    if (e.session !== day || e.direction !== direction || !(e.at <= now) || sessionAt(e.at) !== day ||
        !e.evidenceIds?.length || !e.sources?.length) continue;
    const sources = e.sources.filter(s => e.evidenceIds.includes(s.id))
      .map(({ headline: title, source, publishedAt }) => ({ title, source, publishedAt }));
    if (sources.length !== e.evidenceIds.length || !sources.every(s => cited(s, e.at))) continue;
    const cause = (l: keyof Shock['copy']) => tidyText(e.copy[l]?.cause || '').trim();
    const text = { en: cause('en'), ko: cause('ko'), ja: cause('ja') };
    if (!publishable(text, 0)) continue;
    return { kind: 'futures', at: e.at, sources, text };
  }
  return null;
}

/** 두 곳 이상의 매체가 확인한 «시장 전체»의 이유 — 스위치가 꺼져 있거나 읽지 못하면 아래 두 근거로 내려간다 */
async function marketReason(day: string, now: number, direction: 'up' | 'down'): Promise<MarketReason | null> {
  const [on, doc] = await mgetFromCacheStrict<unknown>([MARKET_WHY_SWITCH, marketWhyKey(day)]).catch(() => [null, null]);
  const d = doc as MarketWhyDoc | null;
  if ((on !== 1 && on !== '1') || !marketWhyFits(d, day, now, direction)) return null;
  const { en, ko, ja } = d.line;
  return { kind: 'market', at: d.at, sources: d.sources, text: { en, ko, ja } };
}

function empty(now: number): MarketView {
  const day = moveDay(now);
  return { day, now, session: whySession(day, now), indices: benchmarks.map(ticker => ({ ticker, quote: null })),
    sectors: [], stocks: [], reason: null, modified: null };
}

async function build(now: number): Promise<MarketView> {
  const v = empty(now);
  const rows = await readWhyMarketRows(now);
  if (!rows.length) return v;
  const quotes = new Map(rows.map(r => [r.ticker, r.quote]));
  const fund = (ticker: string) => ({ ticker, quote: quotes.get(ticker) ?? null });
  v.indices = benchmarks.map(fund);
  v.sectors = sectorFunds.map(fund);
  v.stocks = rows.flatMap(({ current: move, quote }) => {
    if (!move) return [];
    const change = quote?.change ?? move.change;
    return publishable(move.text, change) ? [{ move, change, at: quote?.at ?? move.at }] : [];
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.move.ticker.localeCompare(b.move.ticker));
  const direction = marketDirection(v.indices);
  if (direction === 'unknown') return v;
  try {
    if (direction !== 'mixed') v.reason = await marketReason(v.day, now, direction) ?? shockReason(await readSessionShocks(v.day), v.day, now, direction);
  } catch {
    // 상위 근거의 읽기 실패를 정상적인 근거 없음으로 해석하지 않는다.
    return v;
  }
  v.reason ??= sectorReason(v.stocks, direction, v.sectors);
  if (v.reason) v.modified = Math.max(v.reason.at, ...[...v.indices, ...v.sectors].map(f => f.quote?.at ?? 0),
    ...v.stocks.map(s => Math.max(s.at, s.move.at)));
  return v;
}

// 레이아웃은 요청별 기기·쿠키를 사용한다. 공개 데이터만 세션별로 캐시하고 스위치는 다시 확인한다.
let saved: { stamp: string; result: Promise<MarketView> } | undefined;
async function snapshot(now: number) {
  const day = moveDay(now);
  const stamp = [day, whySession(day, now), Math.floor(now / 300000)].join('/');
  if (saved?.stamp === stamp) {
    const { result } = saved;
    const [on] = await mgetFromCacheStrict([MOVE_PUBLIC_SWITCH]);
    if (on !== 1 && on !== '1') {
      if (saved?.result === result) saved = undefined;
      return empty(now);
    }
    return result;
  }
  const result = build(now);
  saved = { stamp, result };
  let view: MarketView | undefined;
  try {
    view = await result;
    return view;
  } finally {
    if (!view?.modified && saved?.result === result) saved = undefined;
  }
}

export const readWhyMarket = cache(async (now = Date.now()): Promise<MarketView> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<MarketView>(resolve => { timer = setTimeout(() => resolve(empty(now)), 5000); });
    return await Promise.race([snapshot(now), timeout]);
  } catch {
    return empty(now);
  } finally {
    clearTimeout(timer);
  }
});
