import { getNightLastTrade } from '@/services/intrinioClient';
import { mgetFromCacheStrict, setInCache } from '@/services/redisClient';
import { hasNoNightTrade, isCurrentPre, isNightPrint, latestNightQuote, type NightQuote, type NightWindow } from '@/lib/nightQuote';

// NIGHT price for the app's stock-detail extended field (Nasdaq overnight, 21:00–04:00 ET).
// Deliberately simple: no locks, no new proxy endpoints, ordinary get/set only.
//  · per symbol per night, three keys: confirmed print (only ever written with a night print),
//    last check {at, empty}, and the PRE marker
//  · at most one vendor check per symbol per 30s from an instance; the check time is recorded
//    before the call, including when the vendor fails
//  · per-instance hard cap: 30 vendor calls in any rolling 60s, reserved synchronously before any
//    await and timed by the moment each request actually leaves; a shared per-minute counter
//    (advisory, not atomic) on top
//  · shared store unreadable → zero vendor calls
//  · a confirmed print is never replaced by an older print, an empty record or an error on an
//    instance or in its responses
//  · once PRE is confirmed (store or this instance) the symbol answers {pre:true} for the session
// Accepted, bounded (plain get/set has no compare-and-set): across instances a delayed write can
// leave an older night print in the shared key, and two instances can both check one symbol in the
// same 30s. Both last at most one 30s check cycle — the next check rewrites the vendor's latest —
// and the per-instance cap bounds the calls. Clients keep the newest print they have seen.

export const NIGHT_FRESH_MS = 30_000;
export const NIGHT_SHARED_PER_MIN = 120;
export const NIGHT_LOCAL_PER_MIN = 30;

type Check = { at: number; empty: boolean };
export type NightRow = NightQuote | { pre: true } | { status: 'none' | 'unknown' };
const UNKNOWN: NightRow = { status: 'unknown' };
const NONE: NightRow = { status: 'none' };
const PRE: NightRow = { pre: true };

const k = (w: NightWindow, s: string) => `app:night:v4:${w.date}:${s}`;
const budgetKey = (now: number) => `app:night:budget:v4:${Math.floor(now / 60_000)}`;
// Store TTLs get up to −10% jitter: size them so they still outlive the window.
const ttl = (w: NightWindow, now: number) => Math.max(600, Math.ceil((w.end - now) / 1000 / 0.85) + 600);

const localQ = new Map<string, { q: NightQuote; end: number }>();
const localPre = new Map<string, number>();
const localChecked = new Map<string, number>();
const localNone = new Map<string, number>(); // last check found no night trade (until window end)
// Each entry is a reserved send: reserved synchronously, re-stamped with the moment the request
// actually leaves, and it expires 60s after that — so no 60s window can ever hold more than 30 sends.
const localSends: Array<{ t: number }> = [];
// An entry occupies 61s (1s margin for the gap between the pre-fetch stamp and the fetch itself).
const SEND_SPAN_MS = 61_000;
const pending = new Map<string, Promise<NightRow>>();

export function _resetNightRouteForTest() {
    localQ.clear(); localPre.clear(); localNone.clear(); localChecked.clear(); localSends.length = 0; pending.clear();
}

function localRoom() {
    const cutoff = Date.now() - SEND_SPAN_MS;
    for (let i = localSends.length - 1; i >= 0; i--) if (localSends[i].t <= cutoff) localSends.splice(i, 1);
    return Math.max(0, NIGHT_LOCAL_PER_MIN - localSends.length);
}

function best(w: NightWindow, now: number, ...qs: Array<NightQuote | null | undefined>): NightQuote | null {
    return qs.reduce<NightQuote | null>((acc, q) => latestNightQuote(acc, q ?? null, w, now), null);
}

function keepLocal(key: string, q: NightQuote | null, w: NightWindow, now: number) {
    const merged = best(w, now, localQ.get(key)?.q, q);
    if (merged) localQ.set(key, { q: merged, end: w.end });
    return merged;
}

/** The previous regular session's official close from this record, only with a matching date; otherwise none («—»). */
function reference(raw: NonNullable<Awaited<ReturnType<typeof getNightLastTrade>>>, w: NightWindow) {
    return raw.eodClose && raw.eodClose > 0 && raw.eodDate === w.previousSession ? { price: raw.eodClose, date: raw.eodDate } : null;
}

async function check(symbol: string, w: NightWindow, known: NightQuote | null, slot: { t: number }): Promise<NightRow> {
    const key = k(w, symbol);
    if (Date.now() >= w.end) return UNKNOWN;
    // The slot is re-stamped at the moment the request actually leaves (after the client's cache
    // lookup and concurrency queue); the call is refused at the window end.
    const raw = await getNightLastTrade(symbol, Math.min(Date.now() + 5000, w.end), () => {
        slot.t = Date.now();
        localChecked.set(key, slot.t); // the 30s spacing counts from the actual send
    }).catch(() => null);
    const at = Date.now();
    if (at >= w.end) return UNKNOWN;
    const life = ttl(w, at);
    const noteCheck = (empty: boolean) => setInCache(key + ':c', { at, empty } satisfies Check, life).catch(() => false);
    if (!raw) { localNone.delete(key); await noteCheck(false); return localPrint(key, w, at) ?? known ?? UNKNOWN; } // vendor error
    if (isCurrentPre(raw.price, raw.time, w, at)) {
        localPre.set(key, w.end);
        await setInCache(key + ':pre', true, life).catch(() => false);
        return PRE;
    }
    const print = { price: raw.price, time: raw.time } as NightQuote;
    if (isNightPrint(print, w, at)) {
        localNone.delete(key);
        const fresh: NightQuote = { ...print, ref: reference(raw, w) };
        // Read-merge-write the confirmed print; only night prints are ever written to this key.
        const stored = await mgetFromCacheStrict<NightQuote>([key + ':q']).then(r => r[0]).catch(() => null);
        const next = keepLocal(key, best(w, at, stored, known, fresh), w, at)!;
        await setInCache(key + ':q', next, life).catch(() => false);
        await noteCheck(false);
        return next;
    }
    const empty = hasNoNightTrade(print, w, at);
    if (empty) localNone.set(key, w.end); else localNone.delete(key);
    await noteCheck(empty);
    return localPrint(key, w, at) ?? known ?? (empty ? NONE : UNKNOWN);
}

/** «none» only from the newest fresh check (this instance's own send or the shared record) that found no trade. */
function noTrade(key: string, c: Check | null | undefined, t: number) {
    const fresh = (at: number | undefined) => at != null && at <= t + 5000 && t - at < NIGHT_FRESH_MS;
    const mine = localChecked.get(key);
    const useMine = fresh(mine) && (!fresh(c?.at) || mine! >= c!.at);
    if (useMine) return localNone.has(key);
    return fresh(c?.at) && !!c?.empty;
}

function localPrint(key: string, w: NightWindow, now: number) {
    const q = localQ.get(key)?.q;
    return q && isNightPrint(q, w, now) ? q : null;
}

export async function readNight(symbols: string[], w: NightWindow, now = Date.now()): Promise<Record<string, NightRow>> {
    for (const [key, v] of localQ) if (v.end <= now) localQ.delete(key);
    for (const [key, end] of localPre) if (end <= now) localPre.delete(key);
    for (const [key, end] of localNone) if (end <= now) localNone.delete(key);
    for (const [key, at] of localChecked) if (at <= now - 10 * 60_000) localChecked.delete(key);
    const rows: Record<string, NightRow> = {};
    const isPre = (key: string) => Date.now() >= w.pre && localPre.has(key);
    const open = symbols.filter(s => {
        if (isPre(k(w, s))) { rows[s] = PRE; return false; }
        return true;
    });
    if (!open.length) return rows;

    const lookups = [budgetKey(now), ...open.flatMap(s => [k(w, s) + ':q', k(w, s) + ':c', k(w, s) + ':pre'])];
    let values: unknown[] | null = null;
    try { values = await mgetFromCacheStrict<unknown>(lookups); } catch { /* handled below */ }

    // Everything from here to the vendor calls is synchronous: no other request on this instance can
    // interleave between the decision, the cap reservation and the in-flight registration.
    const t = Date.now();
    const due: Array<{ symbol: string; known: NightQuote | null }> = [];
    const checks = new Map<string, Check | null>();
    const joins: Array<[string, Promise<NightRow>]> = [];
    open.forEach((symbol, i) => {
        const key = k(w, symbol);
        if (isPre(key)) { rows[symbol] = PRE; return; } // confirmed while this request waited
        const inflight = pending.get(key);
        if (!values) {
            // Shared store unavailable: no vendor calls. Join a running check or serve what this instance knows.
            if (inflight) joins.push([symbol, inflight]);
            else rows[symbol] = localPrint(key, w, t) ?? (noTrade(key, null, t) ? NONE : UNKNOWN);
            return;
        }
        const [q, c, pre] = values.slice(1 + i * 3, 4 + i * 3) as [NightQuote | null, Check | null, unknown];
        checks.set(symbol, c);
        if (t >= w.pre && pre === true) { localPre.set(key, w.end); rows[symbol] = PRE; return; }
        keepLocal(key, q, w, t);
        const known = localPrint(key, w, t);
        if (inflight) { joins.push([symbol, inflight]); return; }
        // Fresh if this instance's own send, or the shared check, is within 30s. A shared stamp more
        // than 5s in the future (clock skew between instances) is ignored on its own.
        const fresh = (at: number | undefined) => at != null && at <= t + 5000 && t - at < NIGHT_FRESH_MS;
        if (fresh(localChecked.get(key)) || fresh(c?.at)) {
            rows[symbol] = known ?? (noTrade(key, c, t) ? NONE : UNKNOWN);
            return;
        }
        due.push({ symbol, known });
    });

    const used = Number(values?.[0]) || 0;
    const send = due.slice(0, Math.min(due.length, Math.max(0, NIGHT_SHARED_PER_MIN - used), localRoom()));
    for (const d of due.slice(send.length)) rows[d.symbol] = d.known ?? UNKNOWN;
    const tasks: Array<[string, Promise<NightRow>]> = send.map(({ symbol, known }) => {
        const key = k(w, symbol);
        const slot = { t };
        localSends.push(slot);
        localChecked.set(key, t);
        const task = check(symbol, w, known, slot).catch(() => localPrint(key, w, Date.now()) ?? known ?? UNKNOWN)
            .finally(() => { if (pending.get(key) === task) pending.delete(key); });
        pending.set(key, task);
        return [symbol, task];
    });
    // Shared per-minute counter: advisory (not atomic), written without holding up the calls.
    if (send.length) void setInCache(budgetKey(now), used + send.length, 120).catch(() => false);

    await Promise.all([...tasks, ...joins].map(async ([symbol, task]) => { rows[symbol] = await task; }));
    // Before answering, apply what this instance learned while the request waited: PRE wins over
    // any print, and a newer print seen here replaces an older one read earlier.
    const end = Date.now();
    for (const symbol of open) {
        const key = k(w, symbol);
        if (isPre(key)) { rows[symbol] = PRE; continue; }
        const mine = localPrint(key, w, end);
        const row = rows[symbol];
        if (mine) rows[symbol] = best(w, end, mine, row && 'price' in row ? row : null) ?? mine;
        // A «none» decided earlier stands only if the newest check still says so.
        else if (row && 'status' in row && row.status === 'none' && !noTrade(key, checks.get(symbol), end)) rows[symbol] = UNKNOWN;
    }
    return rows;
}
