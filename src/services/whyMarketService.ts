import { cache } from 'react';
import { readSessionShocks } from '@/lib/futuresShock/read';
import { sessionAt, tidyText, type Shock } from '@/lib/futuresShock/event';
import { selectServedBrief } from '@/lib/ai/crossBriefServe';
import type { ClosingNarrative, ReportText } from '@/lib/ai/closingReport';
import { etWallTimeToMs } from '@/lib/marketSession';
import { sessionCloseMinutes } from '@/lib/marketCalendar';
import { marketDirection, publishable, sectorReason, type MarketReason, type MarketView } from '@/lib/seo/whyMarket';
import { benchmarks, readWhyMarketRows, sectorFunds, whySession } from './whyPageService';
import { MOVE_PUBLIC_SWITCH, moveDay } from './watchlistMovePublic';
import { mgetFromCacheStrict } from './redisClient';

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
    const cause = (l: keyof ReportText) => tidyText(e.copy[l]?.cause || '').trim();
    const text = { en: cause('en'), ko: cause('ko'), ja: cause('ja') };
    if (!publishable(text, 0)) continue;
    return { kind: 'futures', at: e.at, sources, text };
  }
  return null;
}

type ReportNews = Source & { id: string; timing: string; publishedEt: string };
export function closingReason(n: ClosingNarrative, news: ReportNews[], at: number, close: number): MarketReason | null {
  if (!n?.why || !n.causeRefs?.length || !news?.length) return null;
  const refs = news.filter(s => s.timing === 'before_or_during_cash_session' && cited(s, close + 59999)
    && n.causeRefs.some(ref => ref.newsId === s.id && ref.kind === 'reported_context'));
  // 날짜·기사 시각이 실제로 들어 있는 서사만 쓴다. 마감 뒤의 소식이나 전망은 이어 붙이지 않는다.
  const first = (l: keyof ReportText) => n.why[l].split(/(?<=。)|(?<!\b[A-Z]\.)(?<=[.!?])\s+/u)
    .map(s => s.trim()).find(s => refs.some(r => s.includes(r.publishedEt))) ?? '';
  const text = { en: first('en'), ko: first('ko'), ja: first('ja') };
  const sources = refs.filter(r => Object.values(text).some(s => s.includes(r.publishedEt)))
    .map(({ title, source, publishedAt }) => ({ title, source, publishedAt }));
  return sources.length && publishable(text, 0) ? { kind: 'close', text, sources, at } : null;
}

async function closeBrief(day: string, now: number) {
  const picked = await selectServedBrief(async key => (await mgetFromCacheStrict([key]))[0], [day]);
  const b = picked?.brief;
  const at = Date.parse(b?.generatedAt), close = etWallTimeToMs(day, sessionCloseMinutes(day));
  if (!(at >= close && at <= now)) return null;
  return closingReason(b.structured?.closingNarrative, b.reportEvidence?.news, at, close);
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
    if (direction !== 'mixed') v.reason = shockReason(await readSessionShocks(v.day), v.day, now, direction);
    if (!v.reason && v.session === 'closed') v.reason = await closeBrief(v.day, now);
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
