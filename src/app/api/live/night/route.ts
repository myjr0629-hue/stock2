import { getNightLastTrade, nightPreSnapshotKey } from '@/services/intrinioClient';
import { compareNightCache, mgetFromCacheStrict, setInCache } from '@/services/redisClient';
import { latestNightQuote, isCurrentPre, isNightPrint, hasNoNightTrade, nightSymbols, nightWindow, type NightQuote, type NightWindow } from '@/lib/nightQuote';
import { admit } from './admission';

export const dynamic = 'force-dynamic';
type Entry = { quote: NightQuote | null; fetchedAt: number };
type Stop = { date: string; end: number };
type Snapshot = { rt?: { last_price?: number; last_time?: string } };
type Row = NightQuote | { pre: true } | { status: 'none' | 'unknown' };
const unknown: Row = { status: 'unknown' };
const minute = 60_000;
const pending = new Map<string, Promise<Row>>();
const localStops = new Map<string, Stop>();

const localEntries = new Map<string, Entry & { end: number }>();

function remember(key: string, entry: Entry | null, w: NightWindow): Entry | undefined {
    const previous = localEntries.get(key);
    if (!entry) return previous;
    const best = {
        quote: latestNightQuote(previous?.quote, entry.quote, w, Date.now()),
        fetchedAt: Math.max(previous?.fetchedAt ?? 0, entry.fetchedAt),
        end: w.end,
    };
    localEntries.set(key, best);
    return best;
}

function cachedRow(entry: Entry | null | undefined, stop: Stop | null, w: NightWindow): Row | undefined {
    const now = Date.now();
    if (now >= w.end) return unknown;
    if (stop?.date === w.date && stop.end === w.end && now >= w.pre) return { pre: true };
    if (entry && entry.fetchedAt <= now && now - entry.fetchedAt < minute) {
        if (entry.quote === null) return { status: 'none' };
        if (isNightPrint(entry.quote, w, now)) return entry.quote;
    }
}

async function readPublished(key: string, w: NightWindow) {
    const [entry, stop] = await mgetFromCacheStrict<Entry | Stop>([key, key + ':pre']);
    return cachedRow(remember(key, entry as Entry | null, w), localStops.get(key) ?? (stop as Stop | null), w);
}

async function waitForOwner(key: string, w: NightWindow, owner?: Promise<Row>): Promise<Row> {
    let expired = false;
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<Row>(resolve => {
        timer = setTimeout(() => { expired = true; resolve(unknown); }, 1500);
    });
    const poll = async () => {
        while (!expired) {
            const row = await readPublished(key, w).catch(() => undefined);
            if (row) return row;
            if (!expired) await new Promise(resolve => setTimeout(resolve, 100));
        }
        return unknown;
    };
    try { return await Promise.race([timeout, owner ?? poll()]); }
    finally { expired = true; clearTimeout(timer!); }
}

async function markPre(key: string, w: NightWindow): Promise<Row> {
    const stop = { date: w.date, end: w.end };
    localStops.set(key, stop);
    await setInCache(key + ':pre', stop, 8 * 3600).catch(() => false);
    return { pre: true };
}

async function refresh(symbol: string, key: string, w: NightWindow): Promise<Row> {
    const admission = await admit(key, w.end);
    if (admission === 'busy') return waitForOwner(key, w);
    if (admission === 'limited') return unknown;
    const { deadline, release } = admission;
    try {
        const cached = await readPublished(key, w).catch(() => undefined);
        if (cached) return cached;
        if (Date.now() >= deadline) return unknown;
        const raw = await getNightLastTrade(symbol, deadline);
        const fetchedAt = Date.now();
        if (fetchedAt >= w.end) return unknown;
        if (isCurrentPre(raw?.price, raw?.time, w, fetchedAt)) return markPre(key, w);
        const quote = isNightPrint(raw, w, fetchedAt) ? raw : null;
        if (!quote && !hasNoNightTrade(raw, w, fetchedAt)) return unknown;
        remember(key, { quote, fetchedAt }, w);
        // The lease can expire in flight. Compare against the actual stored
        // entry on each attempt, including when the vendor reports no trade.
        try {
            for (let attempt = 0; attempt < 3 && Date.now() < w.end; attempt++) {
                const [previous] = await mgetFromCacheStrict<Entry>([key]);
                const local = localEntries.get(key)!;
                const next = {
                    quote: latestNightQuote(previous?.quote, local.quote, w, Date.now()),
                    fetchedAt: Math.max(previous?.fetchedAt ?? 0, local.fetchedAt),
                };
                localEntries.set(key, { ...next, end: w.end });
                if (await compareNightCache(key, previous, next, Math.ceil((w.end - Date.now()) / 1000) + 1)) break;
            }
        } catch { /* The instance retains its observation during a store outage. */ }
        return localEntries.get(key)?.quote ?? { status: 'none' };
    } finally { await release(); }
}

async function readNight(symbols: string[], w: NightWindow) {
    const now = Date.now();
    for (const [key, stop] of localStops) if (stop.end <= now) localStops.delete(key);
    for (const [key, entry] of localEntries) if (entry.end <= now) localEntries.delete(key);
    const keys = symbols.map(s => `app:night:v2:${w.date}:${s}`);
    const pre = now >= w.pre;
    const stopKeys = keys.map(key => key + ':pre');
    const [entries, stops, legacy] = await Promise.all([
        mgetFromCacheStrict<Entry>(keys).catch(() => []),
        pre ? mgetFromCacheStrict<Stop>(stopKeys).catch(() => []) : [],
        pre ? mgetFromCacheStrict<Snapshot | true>([
            ...symbols.map(nightPreSnapshotKey), ...symbols.map(s => `app:night:v1:${w.date}:${s}:pre`),
        ]).catch(() => []) : [],
    ]);
    const results = await Promise.allSettled(symbols.map(async (symbol, i): Promise<Row> => {
        const key = keys[i];
        const row = cachedRow(remember(key, entries[i], w), localStops.get(key) ?? stops[i], w);
        if (row && 'pre' in row) return row;
        const snapshot = legacy[i];
        const rt = snapshot && snapshot !== true ? snapshot.rt : undefined;
        if (legacy[symbols.length + i] === true || isCurrentPre(rt?.last_price, rt?.last_time, w, Date.now())) return markPre(key, w);
        if (row) return row;
        const owner = pending.get(key);
        if (owner) return waitForOwner(key, w, owner);
        const task = refresh(symbol, key, w).finally(() => pending.delete(key));
        pending.set(key, task);
        return task;
    }));
    const rows = Object.fromEntries(results.map((r, i) => [symbols[i], r.status === 'fulfilled' ? r.value : unknown]));
    // Another request can confirm PRE while a sibling symbol in this batch is still resolving.
    const unresolved = symbols.flatMap((s, i) => 'pre' in rows[s] ? [] : [i]);
    if (unresolved.length && Date.now() >= w.pre) {
        const latest = await mgetFromCacheStrict<Stop>(unresolved.map(i => stopKeys[i])).catch(() => []);
        unresolved.forEach((i, j) => {
            const row = cachedRow(null, localStops.get(keys[i]) ?? latest[j], w);
            if (row) rows[symbols[i]] = row;
        });
    }
    return { rows: Date.now() < w.end ? rows : {}, status: results.every((r, i) => r.status === 'rejected' && !('pre' in rows[symbols[i]])) ? 503 : 200 };
}

export async function GET(request: Request) {
    const w = nightWindow(Date.now());
    const symbols = nightSymbols((new URL(request.url).searchParams.get('symbols') || '').split(','));
    const { rows, status } = w && symbols.length ? await readNight(symbols, w) : { rows: {}, status: 200 };
    return Response.json(rows, { status, headers: { 'Cache-Control': 'no-store' } });
}
