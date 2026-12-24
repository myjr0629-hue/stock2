// 공개 페이지·내부 링크·사이트맵은 같은 판정을 쓴다. 생성 경로나 시세 API를 호출하지 않는다.
import { cache } from 'react';
import { prevTradingDate, sessionCloseMinutes } from '@/lib/marketCalendar';
import { etClock, etWallTimeToMs } from '@/lib/marketSession';
import { whyFits } from '@/lib/app/watchlistAiLine';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { PREWARM_TICKERS } from '@/lib/popularTickers';
import { FLOW_TICKERS } from '@/lib/seo/flowTickers';
import { isFlowTicker } from '@/lib/seo/flowTicker';
import { EARNINGS_INDEX_NAMES } from '@/lib/seo/earningsIndex';
import { EARNINGS_PAGE_TICKERS } from '@/lib/seo/earningsPage';
import { getFromCache, mgetFromCacheStrict, setInCache } from './redisClient';
import { peekOfficialSessionClose, SNAP_LAST_GOOD_PREFIX } from './intrinioClient';
import { MOVE_PUBLIC_SWITCH, moveKey, moveDay, publicMove, whyLineOf, type PublicMove } from './watchlistMovePublic';

const symbols = new Set([...FLOW_TICKERS, ...PREWARM_TICKERS, ...EARNINGS_PAGE_TICKERS,
  ...EARNINGS_INDEX_NAMES.keys()].map(canonicalShareClass).filter(isFlowTicker));
symbols.delete('MARKET');
export const isWhyTicker = (ticker: string) => symbols.has(ticker);

type Doc = NonNullable<Parameters<typeof publicMove>[0]>;
type Quote = { price: number; change: number; at: number; session: PublicMove['session'] };
export type WhyMove = Omit<PublicMove, 'sources'> & {
  sector: NonNullable<Doc['facts']>['sector']; market: number | null;
  sources: Array<PublicMove['sources'][number] & { url?: string }>;
};
export type WhyView = {
  ticker: string; day: string; now: number; quote: Quote | null;
  current: WhyMove | null; history: WhyMove[]; modified: number | null;
};

function articleUrl(article: object) {
  if (!('url' in article) || typeof article.url !== 'string' || !/^https?:\/\//i.test(article.url)) return;
  try {
    const url = new URL(article.url);
    if (!url.username && !url.password) return url.href;
  } catch { /* 원문 주소가 없으면 매체만 표시한다. */ }
}

export function whySession(date: string, now: number): Quote['session'] {
  const clock = etClock(now);
  if (clock.date !== date || clock.minutes >= sessionCloseMinutes(date)) return 'closed';
  return clock.minutes < 570 ? 'pre' : 'reg';
}

function citedMove(m: PublicMove, ticker: string) {
  return m.ticker === ticker && Number.isFinite(m.at) && Number.isFinite(m.change) && m.change !== 0 &&
    m.sources.length > 0 && m.sources.every(a => typeof a?.title === 'string' && a.title.trim() &&
      typeof a.source === 'string' && a.source.trim() && Date.parse(a.publishedAt) <= m.at) &&
    moveDay(m.at) === m.date && whySession(m.date, m.at) === m.session &&
    Object.values(m.text).every(s => s.trim());
}

// 읽은 뒤에도 세션 종료와 장중 글의 유효 기간 중 먼저 오는 시각에 공유를 멈춘다.
export function whyShareUntil(ticker: string, m: PublicMove, now: number) {
  if (!isWhyTicker(ticker) || !citedMove(m, ticker) || m.date !== moveDay(now) ||
      m.at > now || m.session !== whySession(m.date, now)) return;
  return m.session === 'closed' ? m.until : Math.min(m.until, m.at + 2 * 3600_000);
}

// 이전 거래일은 작성 당시 세션을 명시한다. 오늘의 만료된 글은 이력으로 되살리지 않는다.
function project(doc: Doc | null, ticker: string, date: string, now: number, current: boolean): WhyMove | null {
  if (!doc?.facts || doc.at > now || !Array.isArray(doc.cited) || doc.cited.some(a => !a)) return null;
  const move = publicMove(doc, date, current ? now : doc.at);
  if (!move || !citedMove(move, ticker)) return null;
  const { sector, market } = doc.facts;
  const articles = doc.cited;
  return { ...move, sector: sector && isFlowTicker(sector.symbol) && Number.isFinite(sector.change) ? sector : null,
    market: Number.isFinite(market) ? market : null,
    sources: move.sources.map((a, i) => ({ ...a, url: articleUrl(articles[i]) })) };
}

type SavedQuote = { rt?: {
  normal_market_hours_last_price?: number; normal_market_hours_last_time?: string;
  last_price?: number; last_time?: string; eod_close_price?: number; eod_close_date?: string;
} };

function intraday(saved: SavedQuote | null, day: string, now: number): Quote | null {
  const rt = saved?.rt, phase = whySession(day, now);
  if (!rt || phase === 'closed' || rt.eod_close_date !== prevTradingDate(day)) return null;
  const price = phase === 'pre' ? rt.last_price : rt.normal_market_hours_last_price;
  const at = Date.parse((phase === 'pre' ? rt.last_time : rt.normal_market_hours_last_time) ?? '');
  const prev = rt.eod_close_price;
  if (!price || !prev || price <= 0 || prev <= 0 || !Number.isFinite(price) || !Number.isFinite(prev) ||
      !Number.isFinite(at) || at > now || now - at > (phase === 'pre' ? 30 : 5) * 60_000 ||
      moveDay(at) !== day || whySession(day, at) !== phase) return null;
  return { price, change: (price / prev - 1) * 100, at, session: phase };
}

/** 마감 뒤 공식 종가가 적재되기 전 — 마감 2분 안의 마지막 정규장 체결. 적재기의 임시 종가(15:57)보다 뒤다 */
function lastRegular(saved: SavedQuote | null, day: string): Quote | null {
  const rt = saved?.rt, price = rt?.normal_market_hours_last_price, prev = rt?.eod_close_price;
  const at = Date.parse(rt?.normal_market_hours_last_time ?? ''), close = etWallTimeToMs(day, sessionCloseMinutes(day));
  if (!price || !prev || !(price > 0) || !(prev > 0) || rt?.eod_close_date !== prevTradingDate(day) ||
      !(at >= close - 120_000 && at <= close + 60_000)) return null;
  return { price, change: (price / prev - 1) * 100, at, session: 'closed' };
}

/** 정규장 중에는 저장된 5분 안 체결값, 마감 뒤에는 그날 공식 종가 — 공급사 호출 없음. 없거나 늦으면 null */
export async function readSessionQuote(ticker: string, now = Date.now()): Promise<Quote | null> {
  const day = moveDay(now);
  const phase = whySession(day, now);
  if (phase === 'pre') return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 800); });
  try {
    const stored = () => mgetFromCacheStrict<SavedQuote>([SNAP_LAST_GOOD_PREFIX + ticker]).then(r => r[0]);
    const saved = phase === 'closed'
      ? closing(ticker, day).then(async official => official ?? lastRegular(await stored(), day))
      : stored().then(s => intraday(s, day, now));
    return await Promise.race([saved, limit]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function closing(ticker: string, day: string): Promise<Quote | null> {
  const row = await peekOfficialSessionClose(ticker, day, prevTradingDate(day));
  if (!row) return null;
  return { price: row.close, change: (row.close / row.prevClose - 1) * 100,
    at: etWallTimeToMs(day, sessionCloseMinutes(day)), session: 'closed' };
}

const TTL = 300_000;
// 종목 페이지가 보여 주는 거래일 수 — 이 기간에 확인된 이유가 하나라도 있으면 검색에 남는다
const HISTORY_DAYS = 20;
let snapshot = { stamp: '', memo: new Map<string, WhyMove | null>() };
// 프록시의 URL 길이와 동시 읽기를 제한한다. 저장본의 모델 응답·미인용 기사 등은 메모에 남기지 않는다.
async function batches<T>(items: T[], read: (part: T[]) => Promise<void>) {
  let offset = 0;
  async function worker() {
    while (offset < items.length) {
      const start = offset;
      offset += 120;
      await read(items.slice(start, offset));
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.ceil(items.length / 120)) }, worker));
}

type Mode = 'market' | 'detail' | 'link' | 'hub' | 'recent' | 'sitemap' | 'feed';
async function read(tickers: string[], day: string, now: number, mode: Mode): Promise<WhyView[]> {
  // 기존 실적·flow의 본문은 링크 조회 지연에 오래 묶이지 않게 한다.
  const budget = mode === 'link' ? 800 : 4000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<WhyView[]>(resolve => { timer = setTimeout(() => resolve([]), budget); });
  try {
    return await Promise.race([load(tickers, day, now, mode, now + budget), limit]);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function load(tickers: string[], day: string, now: number, mode: Mode, deadline: number): Promise<WhyView[]> {
  const [on] = await mgetFromCacheStrict<unknown>([MOVE_PUBLIC_SWITCH]);
  if (on !== 1 && on !== '1') return [];
  const phase = whySession(day, now);
  const stamp = [day, phase, Math.floor(now / TTL)].join('/');
  if (snapshot.stamp !== stamp) snapshot = { stamp, memo: new Map() };
  const { memo } = snapshot;
  const dates = [day];
  const days = mode === 'hub' || mode === 'market' ? 1 : mode === 'recent' ? 2 : mode === 'feed' ? 3 : mode === 'detail' ? HISTORY_DAYS : 5;
  while (dates.length < days) dates.push(prevTradingDate(dates[dates.length - 1]));
  const missing = dates.flatMap(date => tickers.map(ticker => ({ ticker, date, key: moveKey(ticker, date) })))
    .filter(r => !memo.has(r.key));
  await batches(missing, async part => {
    if (Date.now() >= deadline) throw Error('why read timeout');
    const docs = await mgetFromCacheStrict<Doc>(part.map(r => r.key));
    part.forEach(({ key, ticker, date }, i) =>
      memo.set(key, project(docs[i], ticker, date, now, date === day)));
  });

  // 스위치와 장중 체결은 5분 메모 밖에서 매번 대조한다.
  if (Date.now() >= deadline) return [];
  const candidates = tickers.filter(t => mode === 'detail' || (mode === 'market' && marketFunds.has(t)) || memo.get(moveKey(t, day)));
  const quotes = new Map<string, Quote | null>();
  if (phase === 'closed') {
    await Promise.all(candidates.map(async t => {
      const close = closing(t, day);
      quotes.set(t, await (mode === 'feed' || mode === 'market' ? close : close.catch(() => null)));
    }));
    // 공식 종가는 몇 시간 뒤에 적재된다 — 그동안은 마감 2분 안의 마지막 정규장 체결로 본다
    await batches(candidates.filter(t => !quotes.get(t)), async part => {
      const values = await mgetFromCacheStrict<SavedQuote>(part.map(t => SNAP_LAST_GOOD_PREFIX + t));
      part.forEach((t, i) => quotes.set(t, lastRegular(values[i], day)));
    });
  } else {
    await batches(candidates, async part => {
      const values = await mgetFromCacheStrict<SavedQuote>(part.map(t => SNAP_LAST_GOOD_PREFIX + t));
      part.forEach((t, i) => quotes.set(t, intraday(values[i], day, now)));
    });
  }
  // 지난 거래일의 마감 글은 그날 공식 종가로 다시 본다 — 저장 때는 임시 종가라 방향이 뒤집힌 채 이력에 남을 수 있다
  const settled = new Map<string, WhyMove>();
  await Promise.all(dates.slice(1).flatMap(date => tickers.map(async ticker => {
    const key = moveKey(ticker, date), m = memo.get(key);
    if (!m) return;
    const official = m.session === 'closed' ? await closing(ticker, date).catch(() => null) : null;
    if (!official) settled.set(key, m);
    else if (whyFits(whyLineOf(m, 'en'), 'closed', official.change, m.at)) settled.set(key, { ...m, change: official.change });
  })));
  return tickers.map(ticker => {
    const quote = quotes.get(ticker) ?? null;
    const m = memo.get(moveKey(ticker, day));
    const current = m && m.session === phase && m.at <= now && m.until > now &&
      (phase === 'closed' || now - m.at <= 2 * 3600_000) &&
      (quote ? whyFits(whyLineOf(m, 'en'), quote.session, quote.change, now) : phase === 'closed') ? m : null;
    const history = dates.slice(1).flatMap(date => settled.get(moveKey(ticker, date)) ?? []);
    return { ticker, day, now, quote, current, history, modified: current?.at ?? history[0]?.at ?? null };
  });
}

export const benchmarks = ['SPY', 'QQQ', 'DIA', 'IWM'] as const;
export const sectorFunds = ['XLK', 'XLC', 'XLY', 'XLE', 'XLF', 'XLV', 'XLI', 'XLB', 'XLP', 'XLRE', 'XLU'];
const marketFunds = new Set([...benchmarks, ...sectorFunds]);

export function readWhyMarketRows(now: number) {
  return read([...new Set([...symbols, ...marketFunds])], moveDay(now), now, 'market');
}

// 동시에 들어온 목록 요청은 하나로 합친다. 읽기 실패 시 빈 목록을 반환한다.
const pending = new Map<Mode, Promise<WhyView[]>>();
async function list(mode: 'hub' | 'recent' | 'sitemap' | 'feed', now = Date.now()) {
  const active = pending.get(mode);
  if (active) return active;
  const request = read([...symbols], moveDay(now), now, mode).finally(() => pending.delete(mode));
  pending.set(mode, request);
  return request;
}

export async function readWhyFeed(now: number): Promise<WhyMove[]> {
  const rows = await list('feed', now);
  // 장중 글은 작성 시각의 수치와 시각을 함께 싣고, 마감 글은 그날 종가로 맞춘다
  return rows.flatMap(v => !v.current ? v.history : [v.current.session === 'closed' && v.quote ? { ...v.current, change: v.quote.change } : v.current, ...v.history]);
}

export const readWhyHub = cache(async () => {
  const rows = (await list('hub')).flatMap(v => v.current ? [{ move: v.current, change: v.quote?.change ?? v.current.change, at: v.quote?.at ?? v.current.at }] : []);
  // 장 전·개장 직후처럼 오늘 확인된 이유가 아직 없으면 직전 거래일 종가로 확정된 이유를 그 날짜로 보여 준다 — 빈 화면·검색 제외가 매일 반복됐다(12/24)
  if (!rows.length) rows.push(...(await list('recent')).flatMap(v => v.history.filter(m => m.session === 'closed').map(move =>
    ({ move, change: move.change, at: etWallTimeToMs(move.date, sessionCloseMinutes(move.date)) }))));
  return rows.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.move.ticker.localeCompare(b.move.ticker));
});

// 전 종목을 20거래일치 읽을 수는 없다 — 이유가 확인된 종목과 시각만 따로 적어 사이트맵이 한 번에 읽는다
const SEEN_KEY = 'why-page:seen:v1';
type Seen = Record<string, number>;
function recentSeen(seen: Seen | null, now: number): Seen {
  let first = moveDay(now);
  for (let i = 1; i < HISTORY_DAYS; i++) first = prevTradingDate(first);
  return Object.fromEntries(Object.entries(seen ?? {}).filter(([t, at]) =>
    isWhyTicker(t) && Number.isFinite(at) && at <= now && moveDay(at) >= first));
}

/** 이유를 만드는 크론만 부른다(쓰는 곳 하나). 읽기에 실패하면 지난 목록을 지우지 않도록 쓰지 않는다. */
export async function rememberWhyPages(moves: Array<Pick<WhyMove, 'ticker' | 'at'>>, now: number) {
  const [saved] = await mgetFromCacheStrict<Seen>([SEEN_KEY]);
  const seen = recentSeen(saved, now);
  for (const { ticker, at } of moves) if (at > (seen[ticker] ?? 0)) seen[ticker] = at;
  await setInCache(SEEN_KEY, seen, 35 * 86400);
}

export async function whySitemapEntries() {
  const views = await list('sitemap');
  if (!views.length) return [];   // 공개 스위치가 꺼졌거나 읽기 실패 — 지난 목록도 내보내지 않는다
  const entries = views.flatMap(v => v.modified ? [{ path: '/why/' + v.ticker, at: v.modified }] : []);
  const listed = new Set(entries.map(e => e.path));
  const seen = recentSeen(await getFromCache<Seen>(SEEN_KEY).catch(() => null), Date.now());
  for (const [t, at] of Object.entries(seen)) if (!listed.has('/why/' + t)) entries.push({ path: '/why/' + t, at });
  const latest = Math.max(0, ...views.map(v => v.current?.at ?? v.history.find(m => m.session === 'closed' && m.date === prevTradingDate(v.day))?.at ?? 0));
  if (latest) entries.push({ path: '/why', at: latest });
  return entries;
}

export const readWhyPage = cache(async (ticker: string, mode: 'detail' | 'link' = 'detail'): Promise<WhyView> => {
  const now = Date.now(), day = moveDay(now);
  const [view] = await read([ticker], day, now, mode);
  return view ?? { ticker, day, now, quote: null, current: null, history: [], modified: null };
});
