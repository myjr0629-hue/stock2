import { reportPushPath } from '@/lib/app/reportLink';
import { quoteSessionLive } from '@/lib/ai/watchlistStockFacts';
import { etDateOf, inRegularSession, prevTradingDate } from '@/lib/signals/calendar';
import { tapPathOf } from '@/lib/signals/copy';
import type { SignalDevice } from '@/lib/signals/types';
import type { StoredLine } from '@/services/watchlistAiLineService';
import { aiLineFromText, type AiLineResult } from './aiLine';
import type { EarningsEvent } from './newbieD1';
import type { SignalPushItem } from './sendSignal';

type Locale = SignalDevice['locale'];
type Report = { date: string; lines: Record<Locale, AiLineResult> };
type WideData = {
  stock(tickers: string[], locale: Locale, now: number): Promise<{ ticker: string; body: string } | null>;
  closing(): Promise<Report | null>;
};
const md = (date: string) => Number(date.slice(5, 7)) + '/' + Number(date.slice(8));

function changeBody(change: number, locale: Locale) {
  const pct = (change > 0 ? '+' : '') + change + '%';
  return { ko: `전 거래일 종가 대비 ${pct}`, en: `${pct} from the previous close`, ja: `前営業日終値比 ${pct}` }[locale];
}

type SavedQuote = { rt?: { normal_market_hours_last_price?: number; normal_market_hours_last_time?: string;
  eod_close_price?: number; eod_close_date?: string } };

export function measuredChange(record: SavedQuote | null, today: string, previous: string, now: number) {
  const rt = record?.rt;
  const price = rt?.normal_market_hours_last_price, close = rt?.eod_close_price;
  const trade = Date.parse(rt?.normal_market_hours_last_time ?? '');
  if (!rt || !Number.isFinite(trade) || trade > now || now - trade > 30 * 60_000 || !inRegularSession(trade)
      || etDateOf(trade) !== today || rt.eod_close_date !== previous
      || typeof price !== 'number' || !(price > 0) || typeof close !== 'number' || !(close > 0)) return null;
  const change = (price - close) / close * 100;
  return Number.isFinite(change) ? Number(change.toFixed(2)) : null;
}

export function stockBody(ticker: string, record: StoredLine | null, locale: Locale, now: number, insight?: string) {
  if (!record || record.t !== ticker || !Number.isFinite(record.at) || record.at > now) return null;
  const q = record.facts?.quote;
  if (q?.subject === ticker && q.price > 0 && (q.session === 'reg' || q.session === 'closed')
      && q.comparisonBasis === 'previous-regular-close' && q.sessionDate === etDateOf(now)
      && typeof q.changePct === 'number' && Number.isFinite(q.changePct) && quoteSessionLive(q, record.at, now)) {
    return changeBody(q.changePct, locale);
  }
  return aiLineFromText(insight, { locale, englishSource: record.insight?.en, currentYear: Number(etDateOf(now).slice(0, 4)) }).line;
}

export function createWideData(day: string): WideData {
  const stocks = new Map<string, StoredLine | null>();
  const quotes = new Map<string, SavedQuote | null>();
  const previous = prevTradingDate(day);
  let report: Promise<Report | null> | undefined;
  async function readClosing() {
    const date = previous;
    const [{ selectServedBrief }, { getFromCache }] = await Promise.all([
      import('@/lib/ai/crossBriefServe'), import('@/services/redisClient'),
    ]);
    const selected = await selectServedBrief(key => getFromCache(key), [date]);
    const at = Date.parse(selected?.brief?.generatedAt ?? '');
    if (!Number.isFinite(at) || etDateOf(at) !== date || (selected?.brief?.date && selected.brief.date !== date)) return null;
    const summary = selected?.brief?.structured?.marketOverview?.summary;
    if (!summary) return null;
    const line = (locale: Locale) => aiLineFromText(summary[locale], {
      locale, englishSource: summary.en, currentYear: Number(date.slice(0, 4)),
    });
    return { date, lines: { ko: line('ko'), en: line('en'), ja: line('ja') } };
  }
  return {
    closing: () => report ??= readClosing().catch(() => null),
    async stock(tickers, locale, now) {
      const unread = tickers.filter(t => !quotes.has(t));
      if (unread.length) {
        const [{ SNAP_LAST_GOOD_PREFIX }, { mgetFromCache }] = await Promise.all([
          import('@/services/intrinioClient'), import('@/services/redisClient'),
        ]);
        const values = await mgetFromCache<SavedQuote>(unread.map(t => SNAP_LAST_GOOD_PREFIX + t)).catch(() => []);
        unread.forEach((t, i) => quotes.set(t, values[i] ?? null));
      }
      for (const ticker of tickers) {
        const change = measuredChange(quotes.get(ticker) ?? null, day, previous, now);
        if (change !== null) return { ticker, body: changeBody(change, locale) };
      }
      const { readLines, aiLineOff, insightLiveAt } = await import('@/services/watchlistAiLineService');
      if (aiLineOff()) return null;
      const missing = tickers.filter(t => !stocks.has(t));
      if (missing.length) {
        const { off, lines } = await readLines(missing, undefined, now);
        for (const t of missing) stocks.set(t, off ? null : lines[t] ?? null);
      }
      for (const ticker of tickers) {
        const rec = stocks.get(ticker);
        if (!rec) continue;
        const body = stockBody(ticker, rec, locale, now, insightLiveAt(rec, locale, now));
        if (body) return { ticker, body };
      }
      return null;
    },
  };
}

export async function wideItem(device: SignalDevice, events: EarningsEvent[], data: WideData, now: number):
  Promise<{ rank: 2 | 3 | 4; item: SignalPushItem } | null> {
  const { locale, tickers } = device;
  const event = events.find(e => tickers.includes(e.ticker));
  let rank: 2 | 3 | 4, title: string, body: string, payload: Record<string, string>;
  if (event) {
    rank = 2;
    const date = md(event.date);
    title = { ko: '실적 일정', en: 'Earnings calendar', ja: '決算日程' }[locale];
    body = {
      ko: `${event.ticker} 실적 ${date} — 발표 전 체크포인트 보기`,
      en: `${event.ticker} earnings ${date} — View the pre-earnings checklist`,
      ja: `${event.ticker} 決算 ${date} — 発表前のチェックポイントを見る`,
    }[locale];
    payload = { t: event.ticker, path: tapPathOf(event.ticker) };
  } else if (tickers.length) {
    rank = 3;
    const stock = await data.stock(tickers, locale, now);
    if (!stock) return null;
    title = { ko: `${stock.ticker} 종목 요약`, en: `${stock.ticker} stock update`, ja: `${stock.ticker} 銘柄サマリー` }[locale];
    body = stock.body;
    payload = { t: stock.ticker, path: tapPathOf(stock.ticker) };
  } else {
    rank = 4;
    const report = await data.closing();
    const line = report?.lines[locale].line;
    if (!report || !line) return null;
    const date = md(report.date);
    title = { ko: `${date} 장마감 리포트`, en: `${date} market close report`, ja: `${date} 大引けレポート` }[locale];
    body = line;
    payload = { date: report.date, path: reportPushPath('closing', locale, report.date)! };
  }
  return { rank, item: { id: device.dev, token: device.token, platform: device.platform, title, body,
    data: { type: 'newbie_d1', src: `push_newbie_d1_d1r${rank}`, ...payload },
    thread: payload.t ? `sig-${payload.t}` : 'closing', quiet: false } };
}
