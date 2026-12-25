import assert from 'node:assert/strict';
import test from 'node:test';

process.env.INTRINIO_API_KEY = 'test-key';
const FILE = 'https://files.example.test/snapshot.csv';
const CSV = ['SYMBOL,TRADE PRICE,TOTAL TRADE VOLUME,TRADE HIGH PRICE,TRADE LOW PRICE,ASK PRICE,BID PRICE,LAST TRADE TIMESTAMP,LAST ASK TIMESTAMP,LAST BID TIMESTAMP',
    'UPCO,110,900000,111,99,110.1,109.9,,,', 'DNCO,90,900000,101,89,90.1,89.9,,,'].join('\n');
const ROWS = [['UPCO', 100, 101, 99, 100, 800000, 0, 0], ['DNCO', 100, 101, 99, 100, 800000, 0, 0]];
const realFetch = globalThis.fetch;
const realSetTimeout = globalThis.setTimeout;

function load(hang: boolean) {
    const id = require.resolve('../src/services/intrinioClient');
    delete require.cache[id];
    const seen = { file: 0, aborted: 0 };
    globalThis.fetch = (async (input: any, init: any = {}) => {
        const url = String(input?.url ?? input);
        if (url === FILE) {
            seen.file++;
            if (hang) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: () => new Promise((_, reject) => {
                init.signal?.addEventListener('abort', () => { seen.aborted++; reject(new Error('aborted')); });
            }) } as any;
            await new Promise((r) => realSetTimeout(r, 20));
            return new Response(CSV);
        }
        if (url.includes('securities/snapshots')) return Response.json({ snapshots: [{ files: [{ url: FILE }] }] });
        if (url.includes('eod%3Asnapshot') || url.includes('eod:snapshot')) return Response.json({ result: { date: '2026-12-23', rows: ROWS } });
        return Response.json({ result: null });
    }) as any;
    return { mod: require('../src/services/intrinioClient'), seen };
}
const restore = () => { globalThis.fetch = realFetch; globalThis.setTimeout = realSetTimeout; };

test('무버의 동시 호출 셋은 전 종목 파일을 한 번만 받고, 끝난 뒤에는 저장본을 쓴다', async () => {
    const { mod, seen } = load(false);
    try {
        const [up, down, all] = await Promise.all([
            mod.getMoversIntrinio('gainers'), mod.getMoversIntrinio('losers'), mod.getFullMarketSnapshotIntrinio()]);
        assert.equal(seen.file, 1);
        assert.equal(all.tickers.length, 2);
        assert.ok(Array.isArray(up.tickers) && Array.isArray(down.tickers));
        await mod.getFullMarketSnapshotIntrinio();
        assert.equal(seen.file, 1);
    } finally { restore(); }
});

test('내려받기가 멈추면 시한에 끊고 응답하며, 다음 호출은 다시 받는다', async () => {
    const { mod, seen } = load(true);
    globalThis.setTimeout = ((fn: any, ms = 0, ...a: any[]) => realSetTimeout(fn, ms >= 20_000 ? 40 : ms, ...a)) as any;
    try {
        const t0 = Date.now();
        const all = await mod.getFullMarketSnapshotIntrinio();
        assert.equal(all.status, 'OK');
        assert.ok(Date.now() - t0 < 5_000);
        assert.equal(seen.aborted, 1);
        await mod.getFullMarketSnapshotIntrinio();
        assert.equal(seen.file, 2);
    } finally { restore(); }
});
