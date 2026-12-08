// Offline: the real getNightLastTrade over the real callIntrinio, with fetch and Redis stubbed.
// Checks the pre-fetch hook (send stamp, deadline margin) and that an empty body is not «no trade».
import assert from 'node:assert/strict';

(async () => {
    process.env.INTRINIO_API_KEY = 'test-key';
    const redisPath = require.resolve('../src/services/redisClient');
    const real = require(redisPath);
    (require as any).cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, children: [], paths: [], exports: {
        ...real, getFromCache: async () => null, setInCache: async () => true, mgetFromCacheStrict: async (k: string[]) => k.map(() => null),
    } };
    const order: string[] = [];
    let body: unknown = {};
    let n = 0;
    (globalThis as any).fetch = async (url: string) => {
        order.push('fetch');
        assert.ok(!String(url).includes('undefined'));
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { getNightLastTrade } = require('../src/services/intrinioClient');
    const call = (end: number) => getNightLastTrade('T' + (n++), end, () => order.push('send')).catch(() => null); // the client throws when the hook refuses; nightRead treats both as a failed call

    // Empty body: no trade fields → failed call (null), never «no trade».
    body = {};
    assert.equal(await call(Date.now() + 5000), null);
    assert.deepEqual(order.splice(0), ['send', 'fetch'], 'send stamp right before the fetch');

    for (const partial of [{ last_time: null }, { last_price: null }]) {
        body = partial;
        assert.equal(await call(Date.now() + 5000), null, 'partial body is a failed call: ' + JSON.stringify(partial));
    }
    order.length = 0;

    // Explicit nulls: a real «no trade» record.
    body = { last_price: null, last_time: null };
    assert.deepEqual(await call(Date.now() + 5000), { price: null, time: null, eodClose: null, eodDate: null, regularLast: null, regularLastTime: null });
    order.length = 0;

    // A normal record keeps the dated official close.
    body = { last_price: 102, last_time: '2026-12-07T02:00:00Z', eod_close_price: 100, eod_close_date: '2026-12-04' };
    const r = await call(Date.now() + 5000);
    assert.deepEqual([r.price, r.eodClose, r.eodDate], [102, 100, '2026-12-04']);
    order.length = 0;

    // Within 1s of the deadline (e.g. 09:30 ET) the hook refuses: no fetch, no send stamp.
    assert.equal(await call(Date.now() + 900), null);
    assert.deepEqual(order, [], 'no fetch inside the deadline margin');
    console.log('nightVendorHook: all passed');
})().catch(e => { console.error(e); process.exit(1); });
