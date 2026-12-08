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
//  · shared store unreadable or budget not writable → zero vendor calls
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
// Each entry is a reserved send: reserved synchronously, re-stamped with the moment the request
// actually leaves, and it expires 60s after that — so no 60s window can ever hold more than 30 sends.
const localSends: Array<{ t: number }> = [];
const pending = new Map<string, Promise<NightRow>>();

export function _resetNightRouteForTest() {
    localQ.clear(); localPre.clear(); localChecked.clear(); localSends.length = 0; pending.clear();
}

function localRoom() {
    const cutoff = Date.now() - 60_000;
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
    slot.t = Date.now(); // the request leaves now
    const raw = await getNightLastTrade(symbol, Date.now() + 5000).catch(() => null);
    const at = Date.now();
    if (at >= w.end) return UNKNOWN;
    const life = ttl(w, at);
    const noteCheck = (empty: boolean) => setInCache(key + ':c', { at, empty } satisfies Check, life).catch(() => false);
    if (!raw) { await noteCheck(false); return known ?? UNKNOWN; } // vendor error
    if (isCurrentPre(raw.price, raw.time, w, at)) {
        localPre.set(key, w.end);
        await setInCache(key + ':pre', true, life).catch(() => false);
        return PRE;
    }
    const print = { price: raw.price, time: raw.time } as NightQuote;
    if (isNightPrint(print, w, at)) {
        const fresh: NightQuote = { ...print, ref: reference(raw, w) };
        // Read-merge-write the confirmed print; only night prints are ever written to this key.
        const stored = await mgetFromCacheStrict<NightQuote>([key + ':q']).then(r => r[0]).catch(() => null);
        const next = keepLocal(key, best(w, at, stored, known, fresh), w, at)!;
        await setInCache(key + ':q', next, life).catch(() => false);
        await noteCheck(false);
        return next;
    }
    const empty = hasNoNightTrade(print, w, at);
    await noteCheck(empty);
    return known ?? (empty ? NONE : UNKNOWN);
}

export async function readNight(symbols: string[], w: NightWindow, now = Date.now()): Promise<Record<string, NightRow>> {
    for (const [key, v] of localQ) if (v.end <= now) localQ.delete(key);
    for (const [key, end] of localPre) if (end <= now) localPre.delete(key);
    for (const [key, at] of localChecked) if (at <= now - 10 * 60_000) localChecked.delete(key);
    const afterPre = now >= w.pre;
    const rows: Record<string, NightRow> = {};
    const open = symbols.filter(s => {
        if (afterPre && localPre.has(k(w, s))) { rows[s] = PRE; return false; }
        return true;
    });
    if (!open.length) return rows;

    const lookups = [budgetKey(now), ...open.flatMap(s => [k(w, s) + ':q', k(w, s) + ':c', k(w, s) + ':pre'])];
    let values: unknown[];
    try {
        values = await mgetFromCacheStrict<unknown>(lookups);
    } catch {
        // Shared store unavailable: no vendor calls. Serve what this instance already confirmed.
        for (const s of open) rows[s] = localQ.get(k(w, s))?.q && isNightPrint(localQ.get(k(w, s))!.q, w, now) ? localQ.get(k(w, s))!.q : UNKNOWN;
        return rows;
    }

    const due: Array<{ symbol: string; known: NightQuote | null }> = [];
    open.forEach((symbol, i) => {
        const key = k(w, symbol);
        const [q, c, pre] = values.slice(1 + i * 3, 4 + i * 3) as [NightQuote | null, Check | null, unknown];
        if (afterPre && pre === true) { localPre.set(key, w.end); rows[symbol] = PRE; return; }
        const known = keepLocal(key, q, w, now) && isNightPrint(localQ.get(key)!.q, w, now) ? localQ.get(key)!.q : null;
        // A check already running on this instance: join it instead of answering early.
        if (pending.has(key)) { due.push({ symbol, known }); return; }
        const checkedAt = Math.max(c?.at ?? 0, localChecked.get(key) ?? 0);
        if (checkedAt <= now && now - checkedAt < NIGHT_FRESH_MS) {
            rows[symbol] = known ?? (c?.empty ? NONE : UNKNOWN);
            return;
        }
        due.push({ symbol, known });
    });
    if (!due.length) return rows;

    // Decide and count synchronously (no await in between), so concurrent requests on this
    // instance see the sends already charged.
    const used = Number(values[0]) || 0;
    const fresh = due.filter(d => !pending.has(k(w, d.symbol)));
    const send = fresh.slice(0, Math.min(fresh.length, Math.max(0, NIGHT_SHARED_PER_MIN - used), localRoom()));
    const stamp = Date.now();
    const slots = new Map<string, { t: number }>();
    for (const d of send) {
        const slot = { t: stamp };
        localSends.push(slot); slots.set(d.symbol, slot);
        localChecked.set(k(w, d.symbol), stamp);
    }
    const tasks = new Map<string, Promise<NightRow>>();
    const releases = new Map<string, (row: NightRow) => void>();
    for (const d of send) {
        const key = k(w, d.symbol);
        const task = new Promise<NightRow>(resolve => releases.set(d.symbol, resolve));
        pending.set(key, task);
        tasks.set(d.symbol, task.finally(() => pending.delete(key)));
    }
    const charged = send.length ? await setInCache(budgetKey(now), used + send.length, 120).catch(() => false) : true;

    await Promise.all(due.map(async ({ symbol, known }) => {
        const key = k(w, symbol);
        const mine = tasks.get(symbol);
        if (mine) {
            releases.get(symbol)!(charged ? await check(symbol, w, known, slots.get(symbol)!).catch(() => known ?? UNKNOWN) : known ?? UNKNOWN);
            rows[symbol] = await mine;
            return;
        }
        const inflight = pending.get(key);
        rows[symbol] = inflight ? await inflight : known ?? UNKNOWN;
    }));
    return rows;
}
