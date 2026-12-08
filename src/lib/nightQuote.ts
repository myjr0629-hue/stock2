import { etDateOf, etMinutesOf, isNonTradingDay, prevTradingDate } from './marketCalendar';
import { relatedSourceTimeMs } from './relatedRowMerge';
import type { PriceDisplayInput } from '../utils/calcPriceDisplay';
import { etWallToMs } from './vendorTime';

export interface NightQuote { price: number; time: string }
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

export function currentPrePrice(input: PriceDisplayInput, now = Date.now(), w = nightWindow(now)): number | undefined {
    if (!w || now < w.pre) return;
    if (isCurrentPre(input.liveExtPrice, input.liveExtTime, w, now)) return input.liveExtPrice!;
    if (isCurrentPre(input.extended?.prePrice, input.extended?.preTime, w, now)) return input.extended!.prePrice!;
}

/** The WS receipt time is not a trade. Only a timestamp supplied by the feed counts,
 *  and only for an actual trade: a fair-value (equities edge) price is not a PRE print. */
export function confirmedPreDate(input: PriceDisplayInput, polled?: { extendedPrice?: number; extendedTime?: string } | null,
    ws?: { price?: number; priceTime?: number; priceBasis?: string | null } | null, now = Date.now(), w = nightWindow(now)) {
    if (!w || now < w.pre) return;
    const ms = relatedSourceTimeMs(ws?.priceTime);
    const wsTrade = ws?.priceBasis === 'trade' && !!ws.price && Number.isFinite(ws.price) && ws.price > 0 && ms != null && ms >= w.pre && ms <= now;
    if (currentPrePrice(input, now, w) || isCurrentPre(polled?.extendedPrice, polled?.extendedTime, w, now) || wsTrade) return w.date;
}

/** Equal timestamps retain the first observed price. */
export function latestNightQuote(previous: NightQuote | null | undefined, incoming: NightQuote | null | undefined, w: NightWindow, now: number) {
    const old = isNightPrint(previous, w, now) ? previous : null;
    if (!incoming || !isNightPrint(incoming, w, now)) return old ?? null;
    return !old || Date.parse(incoming.time) > Date.parse(old.time) ? incoming : old;
}

export function nightSymbols(symbols: readonly string[]): string[] {
    const valid = symbols.map(s => s.trim().toUpperCase()).filter(s => /^[A-Z][A-Z0-9.-]{0,9}$/.test(s));
    return [...new Set(valid)].slice(0, 20);
}
