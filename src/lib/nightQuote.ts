import { etDateOf, etMinutesOf, isNonTradingDay, prevTradingDate } from './marketCalendar';
import { relatedSourceTimeMs } from './relatedRowMerge';
import { etWallToMs } from './vendorTime';

/** ref = the previous regular session's official close, from the same vendor record as the print, with its date. */
export interface NightQuote { price: number; time: string; ref?: { price: number; date: string } | null }
export interface NightWindow { date: string; previousSession: string; start: number; pre: number; end: number }

export function nightWindow(now: number): NightWindow | null {
    const minute = etMinutesOf(now);
    if (minute >= 570 && minute < 1260) return null;
    // At or after 21 ET, the next calendar date owns the session.
    const date = etDateOf(minute >= 1260 ? now + 12 * 3600_000 : now);
    if (isNonTradingDay(date)) return null;
    const [y, m, d] = date.split('-').map(Number);
    return { date, previousSession: prevTradingDate(date), start: etWallToMs(y, m, d - 1, 21), pre: etWallToMs(y, m, d, 4), end: etWallToMs(y, m, d, 9, 30) };
}

function tradedBetween(price: unknown, time: unknown, start: number, end: number, now: number) {
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || typeof time !== 'string') return false;
    // A date alone or a device-local time cannot identify a trade instant.
    if (!/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(time)) return false;
    const ms = Date.parse(time);
    return ms >= start && ms < end && ms <= now;
}

export function isNightPrint(quote: NightQuote | null | undefined, w: NightWindow, now: number) {
    // During the handoff, trades before 04:00 still belong to this night.
    return !!quote && now < w.end && tradedBetween(quote.price, quote.time, w.start, w.pre, now);
}

/** A successful empty trade record or a dated print predating this night. */
export function hasNoNightTrade(quote: NightQuote | null | undefined, w: NightWindow, now: number) {
    return !!quote && ((quote.price == null && quote.time == null) || tradedBetween(quote.price, quote.time, 0, w.start, now));
}

export function isCurrentPre(price: unknown, time: unknown, w: NightWindow, now: number) {
    return now < w.end && tradedBetween(price, time, w.pre, w.end, now);
}

/** PRE has begun only on an actual trade at/after 04:00 ET: the quotes poll with trade basis, a WS
 *  trade tick, or the ticker route's live PRE price (its last trade inside today's PRE window).
 *  Quote mid-points and fair-value prices do not count (they can appear before the first delayed
 *  PRE trade). The server also detects PRE from the vendor's own last trade. */
export function confirmedPreDate(polled?: { extendedPrice?: number; extendedTime?: string; extendedBasis?: string | null } | null,
    ws?: { price?: number; priceTime?: number; priceBasis?: string | null } | null, now = Date.now(), w = nightWindow(now),
    ticker?: { prePrice?: number | null; preTime?: string | null; preKind?: string | null } | null) {
    if (!w || now < w.pre) return;
    const ms = relatedSourceTimeMs(ws?.priceTime);
    const wsTrade = ws?.priceBasis === 'trade' && !!ws.price && Number.isFinite(ws.price) && ws.price > 0 && ms != null && ms >= w.pre && ms <= now;
    const polledTrade = polled?.extendedBasis === 'trade' && isCurrentPre(polled.extendedPrice, polled.extendedTime, w, now);
    const tickerTrade = ticker?.preKind === 'live' && isCurrentPre(ticker.prePrice, ticker.preTime, w, now);
    if (polledTrade || wsTrade || tickerTrade) return w.date;
}

/** The night's reference close is usable only when it is the previous regular session's close. */
export function nightReference(q: NightQuote, w: NightWindow): number {
    const ref = q.ref;
    return ref && ref.date === w.previousSession && Number.isFinite(ref.price) && ref.price > 0 ? ref.price : 0;
}

/** Trade-instant order with sub-millisecond precision: Date.parse keeps only milliseconds, so equal
 *  milliseconds fall back to the full fractional-second digits (offsets are whole minutes, so the
 *  digits past the millisecond are the same digits in any zone). */
function compareTradeTime(a: string, b: string) {
    const d = Date.parse(a) - Date.parse(b);
    if (d !== 0) return d;
    // Digits past the millisecond, trailing zeros dropped: then plain string order is numeric order
    // (.1231 = .123100000), whatever the number of digits.
    const frac = (t: string) => (/:\d{2}\.(\d+)/.exec(t)?.[1] ?? '').slice(3).replace(/0+$/, '');
    const fa = frac(a), fb = frac(b);
    return fa === fb ? 0 : fa > fb ? 1 : -1;
}

/** Newer print wins, with its own record's reference only (never borrowed from another record).
 *  Equal timestamps: the incoming wins when it carries a verified close — the reference has one source
 *  (the EOD store's official close of the previous session, since 12/9 v5), so the latest read is the
 *  current official value; an incoming without one never drops a stored one. */
export function latestNightQuote(previous: NightQuote | null | undefined, incoming: NightQuote | null | undefined, w: NightWindow, now: number) {
    const old = isNightPrint(previous, w, now) ? previous : null;
    if (!incoming || !isNightPrint(incoming, w, now)) return old ?? null;
    if (!old) return incoming;
    const order = compareTradeTime(incoming.time, old.time);
    if (order !== 0) return order > 0 ? incoming : old;
    return nightReference(incoming, w) ? incoming : old;
}

export function nightSymbols(symbols: readonly string[]): string[] {
    const valid = symbols.map(s => s.trim().toUpperCase()).filter(s => /^[A-Z][A-Z0-9.-]{0,9}$/.test(s));
    return [...new Set(valid)].slice(0, 20);
}
