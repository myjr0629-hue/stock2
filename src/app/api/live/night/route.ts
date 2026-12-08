import { getNightLastTrade, nightPreSnapshotKey } from '@/services/intrinioClient';
import { mgetFromCacheStrict, setInCache } from '@/services/redisClient';
import { isCurrentPre, isNightPrint, nightSymbols, nightWindow, type NightQuote } from '@/lib/nightQuote';

export const dynamic = 'force-dynamic';
type Entry = { quote: NightQuote | null };
type Snapshot = { rt?: { last_price?: number; last_time?: string } };
const pending = new Map<string, Promise<NightQuote | null>>();

export async function GET(request: Request) {
    const now = Date.now();
    const w = nightWindow(now);
    const symbols = nightSymbols((new URL(request.url).searchParams.get('symbols') || '').split(','));
    const out: Record<string, NightQuote> = {};
    if (w && symbols.length) {
        const keys = symbols.map(s => `app:night:v1:${w.date}:${s}`);
        const reads = await Promise.all([
            mgetFromCacheStrict<Entry>(keys),
            now >= w.pre ? mgetFromCacheStrict<Snapshot>(symbols.map(nightPreSnapshotKey)) : [],
            now >= w.pre ? mgetFromCacheStrict<boolean>(keys.map(k => k + ':pre')) : [],
        ]).catch(() => null);
        if (!reads) return Response.json({}, { status: 503, headers: { 'Cache-Control': 'no-store' } });
        const [cached, snapshots, stopped] = reads;
        await Promise.all(symbols.map(async (symbol, i) => {
            const key = keys[i];
            if (stopped[i] || Date.now() >= w.end) return;
            const stop = () => setInCache(key + ':pre', true, Math.max(1, Math.ceil((w.end - Date.now()) / 1000)));
            const rt = snapshots[i]?.rt;
            if (isCurrentPre(rt?.last_price, rt?.last_time, w, Date.now())) {
                await stop();
                return;
            }
            let quote = cached[i]?.quote;
            if (!cached[i]) {
                let job = pending.get(key);
                if (!job) {
                    job = (async () => {
                        const raw = await getNightLastTrade(symbol, w.end).catch(() => null);
                        const at = Date.now();
                        if (isCurrentPre(raw?.price, raw?.time, w, at)) {
                            await stop();
                            return null;
                        }
                        const q = isNightPrint(raw, w, at) ? raw : null;
                        await setInCache<Entry>(key, { quote: q }, 60);
                        return q;
                    })().finally(() => pending.delete(key));
                    pending.set(key, job);
                }
                quote = await job;
            }
            if (quote && isNightPrint(quote, w, Date.now())) out[symbol] = quote;
        }));
    }
    return Response.json(w && Date.now() < w.end ? out : {}, { headers: { 'Cache-Control': 'no-store' } });
}
