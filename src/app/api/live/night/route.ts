import { getNightLastTrade, nightPreSnapshotKey } from '@/services/intrinioClient';
import { getUpstashClient, mgetFromCacheStrict } from '@/services/redisClient';
import { isCurrentPre, isNightPrint, nightSymbols, nightWindow, type NightQuote, type NightWindow } from '@/lib/nightQuote';

export const dynamic = 'force-dynamic';
type Entry = { quote: NightQuote | null; fetchedAt: number };
type Stop = { date: string; end: number };
type Snapshot = { rt?: { last_price?: number; last_time?: string } };
type Row = NightQuote | { pre: true };
const minute = 60_000;
const minuteBudget = 120;

function isFresh(entry: Entry | null, now: number): entry is Entry {
    return !!entry && Number.isFinite(entry.fetchedAt) && entry.fetchedAt <= now && now - entry.fetchedAt < minute;
}

function isStopped(stop: Stop | null, w: NightWindow, now: number) {
    return stop?.date === w.date && stop.end === w.end && now >= w.pre && now < stop.end;
}

async function readNight(symbols: string[], w: NightWindow, now: number) {
    // Admissions and NIGHT state must stay on one shared store across instance/failover boundaries.
    const redis = getUpstashClient();
    if (!redis) throw Error('night cache unavailable');
    const keys = symbols.map(s => `app:night:v2:${w.date}:${s}`);
    const stopKeys = keys.map(k => k + ':pre');
    const pre = now >= w.pre;
    // v1 used date-scoped boolean stops in the legacy snapshot store. Upgrade surviving
    // stops on first read so a rollout during PRE cannot bring NIGHT back.
    const [entries, stops, legacy] = await Promise.all([
        redis.mget<(Entry | null)[]>(...keys),
        pre ? redis.mget<(Stop | null)[]>(...stopKeys) : [],
        pre ? mgetFromCacheStrict<Snapshot | true>([
            ...symbols.map(nightPreSnapshotKey), ...symbols.map(s => `app:night:v1:${w.date}:${s}:pre`),
        ]) : [],
    ]);
    const rows = await Promise.all(symbols.map(async (symbol, i): Promise<Row | null> => {
        const key = keys[i];
        const stop = async (): Promise<Row> => {
            // Even the longest PRE handoff (04:00–09:30 ET) fits with TTL jitter.
            await redis.set(stopKeys[i], { date: w.date, end: w.end }, { ex: 8 * 3600 });
            return { pre: true };
        };
        if (isStopped(stops[i], w, Date.now())) return { pre: true };
        const snapshot = legacy[i];
        const rt = snapshot && snapshot !== true ? snapshot.rt : undefined;
        if (legacy[symbols.length + i] === true || isCurrentPre(rt?.last_price, rt?.last_time, w, Date.now())) return stop();
        const cached = entries[i];
        if (isFresh(cached, Date.now())) return cached.quote;
        const lockAt = Date.now();
        if (lockAt >= w.end || !await redis.set(key + ':lock', 1, { nx: true, ex: 60 })) return null;

        // A previous owner may have published after our initial MGET, just before its lease expired.
        const [entry, stopped] = await redis.mget<[Entry | null, Stop | null]>(key, stopKeys[i]);
        if (isStopped(stopped, w, Date.now())) return { pre: true };
        if (isFresh(entry, Date.now())) return entry.quote;
        const bucket = Math.floor(Date.now() / minute);
        const budgetKey = 'app:night:budget:' + bucket;
        const [count] = await redis.multi().incr(budgetKey).expire(budgetKey, 120).exec<[number, number]>();
        if (!Number.isInteger(count) || count < 1) throw Error('night budget unavailable');
        if (count > minuteBudget) return null;
        // getNightLastTrade checks this deadline immediately before its single vendor send.
        const deadline = Math.min(w.end, (bucket + 1) * minute, lockAt + minute);
        if (Date.now() >= deadline) return null;
        const raw = await getNightLastTrade(symbol, deadline);
        const fetchedAt = Date.now();
        if (isCurrentPre(raw?.price, raw?.time, w, fetchedAt)) return stop();
        const quote = isNightPrint(raw, w, fetchedAt) ? raw : null;
        await redis.set(key, { quote, fetchedAt }, { ex: 120 });
        return quote;
    }));
    // A concurrent snapshot reader can see PRE while the lock owner is still fetching NIGHT.
    const pendingNight = rows.flatMap((row, i) => row && 'price' in row ? [i] : []);
    if (Date.now() >= w.pre && pendingNight.length) {
        const latest = await redis.mget<(Stop | null)[]>(...pendingNight.map(i => stopKeys[i]));
        pendingNight.forEach((i, j) => { if (isStopped(latest[j], w, Date.now())) rows[i] = { pre: true }; });
    }
    const out: Record<string, Row> = {};
    const at = Date.now();
    if (at < w.end) rows.forEach((row, i) => {
        if (row && ('pre' in row || isNightPrint(row, w, at))) out[symbols[i]] = row;
    });
    return out;
}

export async function GET(request: Request) {
    const now = Date.now();
    const w = nightWindow(now);
    const symbols = nightSymbols((new URL(request.url).searchParams.get('symbols') || '').split(','));
    const headers = { 'Cache-Control': 'no-store' };
    try {
        return Response.json(w && symbols.length ? await readNight(symbols, w, now) : {}, { headers });
    } catch {
        return Response.json({}, { status: 503, headers });
    }
}
