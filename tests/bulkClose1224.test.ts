import assert from 'node:assert/strict';
import test from 'node:test';

const RealDate = Date;
let now = Date.parse('2026-12-23T21:16:00Z');
let session = 'post';
let date = '2026-12-23';
let provisional = true;
const symbols = Array.from({length: 31}, (_, i) => 'TEST' + i);
const inject = (path: string, exports: any) => {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as any;
};
const saved = (time: string, extra = {}) => ({ at: now, rt: {
    normal_market_hours_last_price: 104, normal_market_hours_last_time: time,
    last_price: 120, last_time: new Date(now).toISOString(), ...extra,
} });
let reads = 0;
let source: any[] = [];
let pending: Promise<any>[] = [];
const row = (ticker: string) => ({ ticker, day: { c: 120 }, prevDay: { c: 100 },
    lastTrade: { p: 120, t: now * 1e6 }, _eodDate: date, _eodClose: provisional ? 101 : 105,
    _eodChg: provisional ? 1 : 5, _eodProvisional: provisional });
let pause: Promise<void> | undefined;
async function poll(flush = true) {
    const { GET } = require('../src/app/api/live/quotes/route');
    const res = await GET(new Request('http://localhost/api/live/quotes?symbols=' + symbols.join(',')));
    assert.equal(res.status, 200);
    if (flush) await Promise.all(pending.splice(0));
    return (await res.json()).data;
}

test('POST·CLOSED 저장본 선별, 조기 폐장, 휴장 다음 날, 확정 교체, PRE·REG 불변', async () => {
    globalThis.Date = class extends RealDate {
        constructor(...args: any[]) { super(...(args.length ? args : [now]) as [any]); }
        static now() { return now; }
    } as any;
    const next = require('next/server');
    inject('next/server', { ...next, after: (fn: any) => pending.push(Promise.resolve().then(fn)) });
    inject('../src/services/massiveClient', { fetchMassive: async () => ({ tickers: symbols.map(row) }) });
    inject('../src/services/marketStatusProvider', { getMarketStatusSSOT: async () => ({ session, isHoliday: false }) });
    inject('../src/services/lastSession', { reconstructLastSession: async () => ({}) });
    inject('../src/services/redisClient', { mgetFromCache: async (keys: string[]) => {
        reads++;
        if (pause) await pause;
        return keys.map(k => source[symbols.findIndex(t => k.endsWith(':' + t))] || null);
    } });
    inject('../src/services/extendedSessionClose', {
        isTradeInExtSession: (_: number, d: string, s: string) => s === 'post' && session === 'post' && d === date,
        peekExtendedSessionClosesAndWarm: async (need: string[]) => ({ values: need.map(() => null) }),
        recallProvisionalPreCloses: async () => [], pickRegularPreClose: () => null,
    });
    inject('../src/lib/hubLiveOverlay', { HUB_OVERLAY_MIN_SYMBOLS: 31, HUB_OVERLAY_MAX_SYMBOLS: 100,
        overlayBulkWithHub: async (results: any[]) => ({ results }) });
    try {
        source = [saved('2026-12-23T20:59:59Z'), null, saved('2026-12-22T20:59:59Z'),
            saved('2026-12-23T21:00:01Z'), saved('2026-12-23T20:45:00Z'),
            saved('2026-12-23T20:45:00Z', { eod_close_price: 106, eod_close_date: date }),
            saved('2026-12-23T20:59:59Z', { normal_market_hours_last_source: 'equities_edge' })];
        let release!: () => void;
        pause = new Promise(resolve => { release = resolve; });
        const cold = await poll(false);
        assert.deepEqual([cold.TEST0.price, cold.TEST0.regularKind, cold.TEST0.provisional], [101, 'unknown', true]);
        release();
        await Promise.all(pending.splice(0));
        pause = undefined;
        const q = await poll();
        assert.equal(q.TEST0.price, 104);
        assert.equal(q.TEST0.regularKind, 'live');
        assert.equal(q.TEST0.regularTime, Date.parse('2026-12-23T20:59:59Z'));
        assert.equal(q.TEST0.priceBasis, 'trade');
        assert.equal(q.TEST0.changePercent, 4);
        assert.equal(q.TEST0.extendedPrice, 120);
        assert.equal(q.TEST0.extendedChangePercent, (120 - 104) / 104 * 100);
        for (const i of [1, 2, 3, 4, 6]) {
            const r = q[symbols[i]];
            assert.deepEqual([r.price, r.previousClose, r.changePercent, r.regularDate], [101, 100, 1, date]);
            assert.equal(r.regularKind, 'unknown');
            assert.notEqual(r.priceBasis, 'eod_close');
        }
        assert.deepEqual([q.TEST5.price, q.TEST5.regularKind], [106, 'close']);
        assert.equal(reads, 1);
        provisional = false;
        const official = (await poll()).TEST0;
        assert.deepEqual([official.price, official.changePercent, official.regularKind, official.priceBasis], [105, 5, 'close', 'eod_close']);
        provisional = true;
        date = '2026-12-24';
        now = Date.parse('2026-12-24T18:16:00Z');
        source = [saved('2026-12-24T17:59:59Z'), saved('2026-12-24T18:01:00Z'), saved('2026-12-24T17:45:00Z')];
        await poll();
        const early = await poll();
        assert.deepEqual([early.TEST0.price, early.TEST1.price, early.TEST2.price], [104, 101, 101]);
        now = Date.parse('2026-12-26T12:00:00Z');
        session = 'closed';
        const weekend = await poll();
        assert.deepEqual([weekend.TEST0.regularDate, weekend.TEST0.price], [date, 104]);
        const count = reads;
        now = Date.parse('2026-12-28T12:00:00Z');
        session = 'pre';
        const pre = (await poll()).TEST0;
        assert.deepEqual([pre.price, pre.previousClose, pre.regularKind], [101, 100, 'close']);
        session = 'regular';
        now = Date.parse('2026-12-28T16:00:00Z');
        assert.equal((await poll()).TEST0.price, 120);
        assert.equal(reads, count);
    } finally { globalThis.Date = RealDate; }
});

test('실제 EOD 병합 → 묶음 어댑터에 캡처 표식이 남고 공식 행에는 없다', async () => {
    const original = global.fetch;
    global.fetch = async input => {
        const key = new URL(String(input)).searchParams.get('key');
        const result = key === 'intrinio:eod:snapshot'
            ? { date: '2026-12-22', prevDate: '2026-12-21', rows: symbols.map(t => [t, 99, 101, 98, 100, 10, 1, 1]) }
            : key === 'intrinio:eod:sessionclose' ? { date: '2026-12-23', rows: { TEST0: [101, 20] } } : null;
        return Response.json({ result });
    };
    const fixed = Date.parse('2026-12-23T21:16:00Z');
    globalThis.Date = class extends RealDate {
        constructor(...args: any[]) { super(...(args.length ? args : [fixed]) as [any]); }
        static now() { return fixed; }
    } as any;
    try {
        const { getFullMarketSnapshotIntrinio } = require('../src/services/intrinioClient');
        const res = await getFullMarketSnapshotIntrinio(symbols);
        assert.equal(res.tickers.find((r: any) => r.ticker === 'TEST0')?._eodProvisional, true);
        assert.ok(res.tickers.some((r: any) => r.ticker === 'TEST1' && !r._eodProvisional));
    } finally { global.fetch = original; globalThis.Date = RealDate; }
});
