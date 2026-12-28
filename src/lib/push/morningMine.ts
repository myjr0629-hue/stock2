import type { ClosingRecord } from './closingWhy';
import { devKey, sanitizeTickers } from '@/lib/signals/plan';
import type { Loc } from '@/lib/signals/types';
import { IMPLIED_LABEL, impliedPctText, impliedForRow, impliedPackStale, impliedRowKey } from '@/lib/earnings/earningsImplied';
import type { OverlayRow } from '@/lib/earningsConfirmed';
import { isCurrentPre, nightWindow, type NightWindow } from '@/lib/nightQuote';
import { nextTradingDate } from '@/lib/signals/calendar';

type Mode = 'off' | 'half' | 'all';
type Arm = 'mine' | 'control' | 'pop' | 'popControl';
type Example = { ticker: string; title: string; body: string };
type Picked = { arm: Arm; example: Example };
export interface MorningSummary {
  mode: Mode;
  split: 'half' | 'all';
  mine: { targets: number; sent: number };
  control: { targets: number; sent: number };
  /** 종목을 담지 않은 기기 — morning-pop:mode 가 켜졌을 때만 */
  pop?: { targets: number; sent: number };
  popControl?: { targets: number; sent: number };
  skipped: Record<string, number>;
  examples?: Record<Loc, Example[]>;
}

export const MORNING_MINE_SWITCH = 'morning-mine:mode';
export const MORNING_POP_SWITCH = 'morning-pop:mode';
// 종목을 담지 않은 기기에는 많이 찾는 종목 가운데 그날 프리마켓에서 가장 크게 움직인 하나를 보낸다.
export const POPULAR = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'AMD', 'AVGO', 'MU', 'PLTR', 'NFLX', 'COIN', 'MSTR', 'INTC', 'TSM'];
export const MORNING_SRC = {
  mine: 'push_morning_mine', control: 'push_morning_control', pop: 'push_morning_pop', popControl: 'push_morning_popctl',
} as const;
export const MORNING_PREPARE_MS = 2000;
const timeout = new Error('morning deadline');
async function bounded<T>(work: () => Promise<T>, deadline: number): Promise<T> {
  const ms = deadline - Date.now();
  if (ms <= 0) throw timeout;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([work(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeout), ms);
    })]);
    if (Date.now() >= deadline) throw timeout;
    return result;
  } finally { clearTimeout(timer); }
}

export async function morningMode(deadline = Infinity, key: string = MORNING_MINE_SWITCH): Promise<Mode> {
  try {
    const mode = await bounded(async () => {
      const { getFromCache } = await import('@/services/redisClient');
      return getFromCache<unknown>(key);
    }, Math.min(deadline, Date.now() + 1500));
    return mode === 'half' || mode === 'all' ? mode : 'off';
  } catch { return 'off'; }
}

type Saved = { at: number; rt?: {
  last_time?: string; last_price?: number; source?: string; security?: { ticker?: string };
  eod_close_price?: number; eod_close_date?: string;
} };

function preChange(ticker: string, row: Saved | null, w: NightWindow, now: number) {
  const rt = row?.rt;
  if (!row || !rt) return 'no_quote';
  if ((rt.security?.ticker != null && rt.security.ticker !== ticker)
      || (rt.source !== 'delayed_sip' && rt.source !== 'cboe_one_delayed')) return 'unverified_trade';
  const close = rt.eod_close_price;
  if (rt.eod_close_date !== w.previousSession || typeof close !== 'number' || !Number.isFinite(close) || close <= 0)
    return 'unverified_close';
  if (typeof rt.last_price !== 'number' || typeof rt.last_time !== 'string'
      || !isCurrentPre(rt.last_price, rt.last_time, w, now)) return 'unverified_trade';
  const at = Date.parse(rt.last_time);
  if (!Number.isFinite(row.at) || row.at > now || at > row.at || now - at > 45 * 60_000) return 'stale';
  const change = (rt.last_price - close) / close * 100;
  if (!Number.isFinite(change)) return 'no_quote';
  // 십진 가격의 1.5% 경계에서만 부동소수점 오차를 보정한다. 표시 반올림은 순위 결정 뒤에 한다.
  return Math.abs(change) + 100 * Number.EPSILON < 1.5 ? 'below_threshold' : change;
}

// 신호의 시간외 저장본만 읽는다. 화면용 API의 공급사 보충 조회·캐시 쓰기는 하지 않는다.
async function readQuotes(tickers: string[], deadline: number) {
  const rows = new Map<string, Saved | null>();
  if (!tickers.length) return rows;
  const [{ mgetFromCacheStrict }, { SNAP_LAST_GOOD_PREFIX }] = await Promise.all([
    import('@/services/redisClient'), import('@/services/intrinioClient'),
  ]);
  for (let i = 0; i < tickers.length; i += 400) {
    if (Date.now() >= deadline) throw timeout;
    const reads = [];
    for (let j = i; j < i + 400 && j < tickers.length; j += 100) {
      const part = tickers.slice(j, j + 100);
      reads.push(mgetFromCacheStrict<Saved>(part.map(t => SNAP_LAST_GOOD_PREFIX + t)).then(values => {
        if (values.length !== part.length) throw Error();
        part.forEach((t, k) => rows.set(t, values[k]));
      }));
    }
    await Promise.all(reads);
  }
  return rows;
}

async function readWidths(events: OverlayRow[], w: NightWindow, deadline: number) {
  const widths = new Map<string, number>();
  if (!events.length) return widths;
  const [{ readImpliedPack }, { isFrozenTime }, { readFrozenExpected }] = await Promise.all([
    import('@/services/earningsImpliedService'),
    import('@/lib/earnings/frozenExpected'), import('@/services/frozenExpectedService'),
  ]);
  if (Date.now() >= deadline) throw timeout;
  const raw = await readImpliedPack();
  const now = Date.now();
  if (now >= deadline) throw timeout;
  const pack = raw && raw.at <= now && !impliedPackStale(raw, now) ? raw : null;
  const frozen = await readFrozenExpected(events, now, { pack, persist: false });
  if (Date.now() >= deadline) throw timeout;
  for (const e of events) {
    const move = isFrozenTime(e, now)
      ? frozen.get(impliedRowKey(e.ticker, e.date))
      : impliedForRow(e, pack, now);
    if (move && 'capturedAt' in move && (!Number.isFinite(move.capturedAt) || move.capturedAt > now)) continue;
    if (move?.session === w.previousSession && Number.isFinite(move.pct) && move.pct > 0)
      widths.set(e.ticker, move.pct);
  }
  return widths;
}

function earningsCopy(e: OverlayRow, day: string, pct: number | undefined, locale: Loc): Example {
  const { ticker } = e;
  const when = e.date !== day ? 'next' : e.hour === 'bmo' ? 'pre' : 'post';
  const [title, schedule] = {
    ko: [ticker + ' 실적 발표', { pre: '오늘 장 시작 전', post: '오늘 장 마감 후', next: '다음 거래일' }[when]],
    en: [ticker + ' earnings', { pre: 'Today before the open', post: 'Today after the close', next: 'Next trading day' }[when]],
    ja: [ticker + ' 決算発表', { pre: '本日の寄り付き前', post: '本日の引け後', next: '次の取引日' }[when]],
  }[locale];
  return { ticker, title, body: pct ? schedule + ' · ' + IMPLIED_LABEL[locale] + ' ' + impliedPctText(pct) : schedule };
}

function preCopy(ticker: string, change: number, locale: Loc): Example {
  const pct = (change > 0 ? '+' : '') + change.toFixed(1) + '%';
  const [title, body] = {
    ko: [ticker + ' 프리마켓', '직전 정규장 종가 대비 ' + pct],
    en: [ticker + ' premarket', pct + ' from the previous regular close'],
    ja: [ticker + ' プレマーケット', '前営業日の通常取引終値比 ' + pct],
  }[locale];
  return { ticker, title, body };
}

async function candidates(records: ClosingRecord[], day: string, summary: MorningSummary, deadline: number, popMode: Mode) {
  const selected = new Map<string, Picked>();
  const skip = (reason: string) => { summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1; };
  const start = Date.now();
  const w = nightWindow(start);
  if (!w || day !== w.date || start < w.pre) {
    summary.skipped.outside_pre = records.length;
    return selected;
  }
  const [{ applyConfirmedEarnings }, { withCalendarOnlyRows, CALENDAR_ONLY_EARNINGS }] = await Promise.all([
    import('@/lib/earningsConfirmed'), import('@/lib/earningsCalendarOnly'),
  ]);
  const next = nextTradingDate(day);
  // 회사 공지만으로 일정을 만든다. 오늘은 시각 구분까지 확정돼야 하고 다음 거래일은 날짜만 쓴다.
  const rank = (e: OverlayRow) => e.date === next ? 2 : e.hour === 'bmo' ? 0 : 1;
  const common = applyConfirmedEarnings<OverlayRow>([], day).rows;
  const events = withCalendarOnlyRows(common, day, CALENDAR_ONLY_EARNINGS).rows
    .filter(e => e.dateStatus === 'confirmed' && (e.date === next || (e.date === day && (e.hour === 'bmo' || e.hour === 'amc'))))
    .sort((a, b) => rank(a) - rank(b));
  const devices = [];
  const needed = new Set<string>();
  const earnings = new Set<OverlayRow>();
  for (const { token, locale, data } of records) {
    if (Date.now() >= deadline) throw timeout;
    const own = sanitizeTickers(data?.watchlist?.t);
    const pop = !own?.length;
    if ((pop && popMode === 'off') || (data?.app && data.app !== 'signum')) { skip('no_watchlist'); continue; }
    const tickers = pop ? POPULAR : own!;
    const event = events.find(e => tickers.includes(e.ticker));
    if (event) earnings.add(event);
    else for (const t of tickers) needed.add(t);
    devices.push({ token, locale, tickers, event, pop });
  }
  const [quotes, widths] = await Promise.all([readQuotes([...needed], deadline), readWidths([...earnings], w, deadline)]);
  const now = Date.now();
  if (now >= deadline || now >= w.end) throw timeout;
  const changes = new Map<string, ReturnType<typeof preChange>>();
  for (const [t, row] of quotes) changes.set(t, preChange(t, row, w, now));
  for (const { token, locale, tickers, event, pop } of devices) {
    if (Date.now() >= deadline) throw timeout;
    let example: Example;
    if (event) {
      example = earningsCopy(event, day, widths.get(event.ticker), locale);
    } else {
      let best = 0, ticker = '', reason = 'no_quote';
      for (const t of tickers) {
        const change = changes.get(t);
        if (typeof change !== 'number') {
          if (change && change !== 'no_quote') reason = change;
          continue;
        }
        if (Math.abs(change) > Math.abs(best)) { best = change; ticker = t; }
      }
      if (!ticker) { skip(reason); continue; }
      example = preCopy(ticker, best, locale);
    }
    const treated = (pop ? popMode : summary.split) === 'all'
      || parseInt(devKey((pop ? 'morning-pop:' : 'morning-mine:') + token)[0], 16) < 8;
    const arm: Arm = pop ? treated ? 'pop' : 'popControl' : treated ? 'mine' : 'control';
    selected.set(token, { arm, example });
    summary[arm]!.targets++;
    const examples = summary.examples?.[locale];
    if (examples && examples.length < 3 && !examples.some(x => x.ticker === example.ticker)) examples.push(example);
  }
  return selected;
}

export async function prepareMorningMine(records: ClosingRecord[], day: string, mode: Mode, dry = false, end = Infinity, popMode: Mode = 'off') {
  const empty = (): MorningSummary => ({
    mode, split: mode === 'all' ? 'all' : 'half', mine: { targets: 0, sent: 0 }, control: { targets: 0, sent: 0 },
    ...(popMode === 'off' ? {} : { pop: { targets: 0, sent: 0 }, popControl: { targets: 0, sent: 0 } }),
    skipped: {}, ...(dry ? { examples: { ko: [], en: [], ja: [] } } : {}),
  });
  let summary = empty();
  let selected = new Map<string, Picked>();
  const deadline = Math.min(end, Date.now() + MORNING_PREPARE_MS);
  try {
    if (mode !== 'off' || dry) selected = await bounded(() => candidates(records, day, summary, deadline, popMode), deadline);
  } catch (err) {
    summary = empty();
    summary.skipped[err === timeout || Date.now() >= deadline ? 'timeout' : 'unavailable'] = records.length;
  }
  return { summary, selected, accepted(token: string) {
    const pick = selected.get(token);
    if (pick) summary[pick.arm]!.sent++;
  } };
}
