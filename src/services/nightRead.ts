import { getNightLastTrade, nightPreSnapshotKey } from '@/services/intrinioClient';
import { mgetFromCacheStrict, setInCache } from '@/services/redisClient';
import { hasNoNightTrade, isCurrentPre, isNightPrint, latestNightQuote, type NightQuote, type NightWindow } from '@/lib/nightQuote';

// NIGHT price for the app's stock-detail extended field (Nasdaq overnight, 21:00–04:00 ET).
// Deliberately simple: no locks, no new proxy endpoints.
//  · one shared cache entry per symbol per night (ordinary get/set)
//  · a vendor check at most every 30s per symbol
//  · shared store unreadable or unwritable → zero vendor calls
//  · a confirmed night print is kept for the whole night: an older print, an empty
//    record or a vendor error never replaces it

export const NIGHT_FRESH_MS = 30_000;
export const NIGHT_SHARED_PER_MIN = 120;
export const NIGHT_LOCAL_PER_MIN = 30;

type Entry = { quote: NightQuote | null; fetchedAt: number };
type Snapshot = { rt?: { last_price?: number; last_time?: string } };
export type NightRow = NightQuote | { pre: true } | { status: 'none' | 'unknown' };
const UNKNOWN: NightRow = { status: 'unknown' };
const NONE: NightRow = { status: 'none' };

const entryKey = (w: NightWindow, s: string) => `app:night:v3:${w.date}:${s}`;
const preKey = (w: NightWindow, s: string) => `app:night:v3:${w.date}:${s}:pre`;
const budgetKey = (now: number) => `app:night:budget:v3:${Math.floor(now / 60_000)}`;

// Per-instance memory: last confirmed print (served while the store is down) and recent vendor sends.
const localEntries = new Map<string, Entry & { end: number }>();
const localSends: number[] = [];
const pending = new Map<string, Promise<NightRow>>();

export function _resetNightRouteForTest() { localEntries.clear(); localSends.length = 0; pending.clear(); }

function localRoom(now: number) {
    while (localSends.length && localSends[0] <= now - 60_000) localSends.shift();
    return Math.max(0, NIGHT_LOCAL_PER_MIN - localSends.length);
}

function keepNight(previous: Entry | null | undefined, w: NightWindow, now: number): NightQuote | null {
    return previous?.quote && isNightPrint(previous.quote, w, now) ? previous.quote : null;
}

function rememberLocal(key: string, entry: Entry, w: NightWindow, now: number): Entry {
    const old = localEntries.get(key);
    const merged = { quote: latestNightQuote(old?.quote, entry.quote, w, now), fetchedAt: Math.max(old?.fetchedAt ?? 0, entry.fetchedAt), end: w.end };
    localEntries.set(key, merged);
    return merged;
}

function stored(entry: Entry | null | undefined, w: NightWindow, now: number): NightRow {
    const q = keepNight(entry, w, now);
    return q ?? UNKNOWN;
}

async function check(symbol: string, w: NightWindow, previous: Entry | null): Promise<NightRow> {
    const key = entryKey(w, symbol);
    const raw = await getNightLastTrade(symbol, Date.now() + 5000).catch(() => null);
    const at = Date.now();
    if (at >= w.end) return UNKNOWN;
    if (isCurrentPre(raw?.price, raw?.time, w, at)) {
        await setInCache(preKey(w, symbol), true, Math.max(60, Math.ceil((w.end - at) / 1000))).catch(() => false);
        return { pre: true };
    }
    let quote: NightQuote | null;
    if (raw && isNightPrint(raw as NightQuote, w, at)) quote = raw as NightQuote;
    else if (raw && hasNoNightTrade(raw as NightQuote, w, at)) quote = null;
    else return stored(previous ?? localEntries.get(key), w, at); // vendor error: serve the last confirmed print

    // Read-compare-write: never let an older observation replace a newer stored print.
    const latest = await mgetFromCacheStrict<Entry>([key]).then(r => r[0]).catch(() => previous);
    const base = latestNightQuote(keepNight(latest, w, at), keepNight(previous, w, at), w, at);
    const next: Entry = { quote: latestNightQuote(base, quote, w, at), fetchedAt: at };
    rememberLocal(key, next, w, at);
    await setInCache(key, next, Math.max(60, Math.ceil((w.end - at) / 1000) + 60)).catch(() => false);
    return next.quote ?? NONE;
}

export async function readNight(symbols: string[], w: NightWindow, now = Date.now()): Promise<Record<string, NightRow>> {
    for (const [k, e] of localEntries) if (e.end <= now) localEntries.delete(k);
    const afterPre = now >= w.pre;
    const keys = symbols.map(s => entryKey(w, s));
    const lookups = [...keys, budgetKey(now), ...(afterPre ? symbols.flatMap(s => [preKey(w, s), nightPreSnapshotKey(s)]) : [])];

    let values: unknown[];
    try {
        values = await mgetFromCacheStrict<unknown>(lookups);
    } catch {
        // Shared store unavailable: no vendor calls. Serve what this instance already confirmed.
        return Object.fromEntries(symbols.map(s => [s, stored(localEntries.get(entryKey(w, s)), w, now)]));
    }

    const rows: Record<string, NightRow> = {};
    const due: Array<{ symbol: string; previous: Entry | null }> = [];
    symbols.forEach((symbol, i) => {
        const entry = values[i] as Entry | null;
        if (afterPre) {
            const pre = values[symbols.length + 1 + i * 2];
            const snap = values[symbols.length + 2 + i * 2] as Snapshot | null;
            if (pre === true || isCurrentPre(snap?.rt?.last_price, snap?.rt?.last_time, w, now)) { rows[symbol] = { pre: true }; return; }
        }
        if (entry && entry.fetchedAt <= now && now - entry.fetchedAt < NIGHT_FRESH_MS) {
            rows[symbol] = keepNight(entry, w, now) ?? (entry.quote === null ? NONE : UNKNOWN);
            return;
        }
        due.push({ symbol, previous: entry });
    });
    if (!due.length) return rows;

    // Budget: shared per-minute counter (approximate under races) plus a hard per-instance cap.
    const used = Number(values[symbols.length]) || 0;
    const room = Math.min(due.length, Math.max(0, NIGHT_SHARED_PER_MIN - used), localRoom(now));
    const fresh = due.filter(d => !pending.has(entryKey(w, d.symbol)));
    const send = fresh.slice(0, room);
    if (send.length && !(await setInCache(budgetKey(now), used + send.length, 120).catch(() => false))) send.length = 0;
    const sendSet = new Set(send.map(d => d.symbol));

    await Promise.all(due.map(async ({ symbol, previous }) => {
        const key = entryKey(w, symbol);
        const inflight = pending.get(key);
        if (inflight) { rows[symbol] = await inflight; return; }
        if (!sendSet.has(symbol)) { rows[symbol] = stored(previous ?? localEntries.get(key), w, now); return; }
        localSends.push(Date.now());
        const task = check(symbol, w, previous).catch(() => stored(previous, w, Date.now())).finally(() => pending.delete(key));
        pending.set(key, task);
        rows[symbol] = await task;
    }));
    return rows;
}

