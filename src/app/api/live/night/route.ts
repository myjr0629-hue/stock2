import { getNightLastTrade, nightPreSnapshotKey } from '@/services/intrinioClient';
import { mgetFromCacheStrict, setInCache } from '@/services/redisClient';
import { isCurrentPre, isNightPrint, hasNoNightTrade, nightSymbols, nightWindow, type NightQuote, type NightWindow } from '@/lib/nightQuote';
import { admit, localPermit } from './admission';

export const dynamic = 'force-dynamic';
type Entry = { quote: NightQuote | null; fetchedAt: number };
type Stop = { date: string; end: number };
type Snapshot = { rt?: { last_price?: number; last_time?: string } };
type Row = NightQuote | { pre: true } | { status: 'none' | 'unknown' };
const unknown: Row = { status: 'unknown' };
const minute = 60_000;
const pending = new Map<string, Promise<Row>>();
const localStops = new Map<string, Stop>();

function cachedRow(entry: Entry | null, stop: Stop | null, w: NightWindow): Row | undefined {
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
    return cachedRow(entry as Entry | null, localStops.get(key) ?? (stop as Stop | null), w);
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
    let deadline = w.end;
    let release: (() => void) | undefined;
    try {
        const admission = await admit(key, w.end);
        if (admission === 'busy') return waitForOwner(key, w);
        if (admission === 'limited') return unknown;
        deadline = admission;
        // A previous owner may have published since the request's first read.
        const cached = await readPublished(key, w);
        if (cached) return cached;
    } catch {
        release = localPermit();
        if (!release) return unknown;
    }
    try {
        if (Date.now() >= deadline) return unknown;
        const raw = await getNightLastTrade(symbol, deadline);
        const fetchedAt = Date.now();
        if (fetchedAt >= w.end) return unknown;
        if (isCurrentPre(raw?.price, raw?.time, w, fetchedAt)) return markPre(key, w);
        const quote = isNightPrint(raw, w, fetchedAt) ? raw : null;
        if (!quote && !hasNoNightTrade(raw, w, fetchedAt)) return unknown;
        await setInCache(key, { quote, fetchedAt }, 120).catch(() => false);
        return quote ?? { status: 'none' };
    } finally { release?.(); }
}

async function readNight(symbols: string[], w: NightWindow) {
    const now = Date.now();
    for (const [key, stop] of localStops) if (stop.end <= now) localStops.delete(key);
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
        const row = cachedRow(entries[i], localStops.get(key) ?? stops[i], w);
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
    const quotes = symbols.flatMap((s, i) => 'price' in rows[s] ? [i] : []);
    if (quotes.length && Date.now() >= w.pre) {
        const latest = await mgetFromCacheStrict<Stop>(quotes.map(i => stopKeys[i])).catch(() => []);
        quotes.forEach((i, j) => {
            const row = cachedRow(null, localStops.get(keys[i]) ?? latest[j], w);
            if (row) rows[symbols[i]] = row;
        });
    }
    return { rows: Date.now() < w.end ? rows : {}, status: results.every(r => r.status === 'rejected') ? 503 : 200 };
}

export async function GET(request: Request) {
    const w = nightWindow(Date.now());
    const symbols = nightSymbols((new URL(request.url).searchParams.get('symbols') || '').split(','));
    const { rows, status } = w && symbols.length ? await readNight(symbols, w) : { rows: {}, status: 200 };
    return Response.json(rows, { status, headers: { 'Cache-Control': 'no-store' } });
}
