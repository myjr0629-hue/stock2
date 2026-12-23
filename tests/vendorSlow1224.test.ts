/**
 * 정규장에 공급사 REST 가 느리거나 실패할 때 /api/live/ticker · /api/live/quotes (2026-12-24)
 * 실행: node --max-old-space-size=1536 -r ./scripts/offline-test-preload.cjs -r ./scripts/offline-test-typescript.cjs tests/vendorSlow1224.test.ts
 * 지키는 것: 마감 시간 안에 답한다 · 다른 거래일 가격/등락을 오늘 값으로 내지 않는다 · 확인 못 하면 만들지 않는다 · 공급사가 정상이면 예전 응답과 같다.
 * 실제 라우트·regularRescue·hubLiveOverlay·달력을 돌린다. 네트워크·저장소만 모의하고 시계는 100배 빠르게 간다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(__dirname, '..');
const SPEED = 100;
const realTimeout = globalThis.setTimeout;
(globalThis as any).setTimeout = (fn: any, ms = 0, ...a: any[]) => realTimeout(fn, ms / SPEED, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RealDate = Date;
const T = (s: string) => RealDate.parse(s);
const NOW = T('2026-12-23T16:20:00Z');            // 수 11:20 ET 정규장 · 직전 거래일 12/22
let base = NOW, started = performance.now();
const clock = () => base + Math.round((performance.now() - started) * SPEED);
const setNow = (ms: number) => { base = ms; started = performance.now(); };
(globalThis as any).Date = class extends RealDate {
    constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(clock()); }
    static now() { return clock(); }
};

const cache = new Map<string, any>();
const copy = (v: any) => (v == null ? v : JSON.parse(JSON.stringify(v)));
let phase = 'regular';
let vendor: (url: string) => Promise<any>;
let official: any = null;
let hub: ((url: string) => Promise<any>) | null = null;
let hubCalls = 0;
const deferred: Array<() => Promise<any>> = [];
(globalThis as any).fetch = async (url: string) => { hubCalls++; if (!hub) throw new Error('hub down'); return { ok: true, json: () => hub!(url) }; };

function mock(name: string, exports: any) {
    const p = require.resolve(name);
    require.cache[p] = { id: p, filename: p, loaded: true, exports } as any;
}
const { NextRequest, NextResponse } = require('next/server');
mock('next/server', { NextRequest, NextResponse, after: (fn: any) => { deferred.push(typeof fn === 'function' ? fn : async () => fn); } });
const S = '../src/services/';
mock(S + 'redisClient', { getFromCache: async (k: string) => copy(cache.get(k) ?? null), mgetFromCache: async (ks: string[]) => ks.map((k) => copy(cache.get(k) ?? null)),
    setInCache: async (k: string, v: any) => { cache.set(k, copy(v)); return true; } });
mock(S + 'intrinioClient', { SNAP_LAST_GOOD_PREFIX: 'snap:', peekOfficialSessionClose: async (_s: string, d: string) => (official?.date === d ? official : null),
    lastIntrinioFailure: () => null, getLastExtendedTradeIntrinio: async () => null });
mock(S + 'massiveClient', { CACHE_POLICY: { LIVE: 'live' }, fetchMassive: (url: string) => vendor(url) });
mock(S + 'marketStatusProvider', { getMarketStatusSSOT: async () => ({ session: phase, isHoliday: false }) });
mock(S + 'lastSession', { reconstructLastSession: async () => ({}) });
const metrics = async () => new Map();
mock(S + 'optionMetricsService', { completeOptionBasis: () => null, editionLevels: () => null, readOptionMetrics: metrics });
mock(S + 'optionAlphaService', { readOptionAlpha: metrics });
mock(S + 'oiNear35Fallback', { readOi35Fallback: async () => null, readLastGoodOi: async () => null });
mock(S + 'stockApi', { getRegularSessionMinuteBars: async () => [] });
mock(S + 'realtimeSessionVwap', { getRealtimeSessionVwap: async () => null, readRealtimeSessionVwap: async () => null });
mock('../src/lib/sessionArchive', { readSessionArchive: async () => null, saveSessionArchive: async () => 'ok' });
mock('../src/lib/intrinioMeter', { upstashMeterStore: { setNxEx: async () => false } });
mock(S + 'buildMeta', { getBuildMeta: () => ({}) });
mock(S + 'alphaEngine', { calculateAlphaScore: () => ({ score: 50, pillars: {} }), calculateWhaleIndex: () => 0, computeImpliedMovePct: () => null, computeIVSkew: () => null });
mock(S + 'xsScores', { ensureXsScores: async () => {} });
mock(S + 'centralDataHub', { sanitizeMaxPain: (x: any) => x, CentralDataHub: { getMarketStatus: async () => ({ session: phase }), _fetchOptionsChain: async () => ({ dataSource: 'fixture', optionsCount: 1, rawChain: [], maxPain: 1 }) } });
mock(S + 'structureService', { getStructureData: async () => ({}), levelsFromStructure: () => null, displayLevels: () => ({}),
    prefetchLevelsWithKeys: (_t: string[], ks: string[]) => ({ extras: Promise.resolve(ks.map((k) => copy(cache.get(k) ?? null))), finish: async () => new Map() }) });
mock(S + 'macroHubProvider', { getMacroSnapshotSSOT: async () => ({}) });
mock(S + 'realtimeMetricsService', { fetchRealtimeMetrics: async () => null });
mock(S + 'darkPool', { getDarkPool: async () => null });
mock('../src/lib/optionLevelGate', { gammaFlipTypeOf: () => null, flipDirectionOf: () => null });
mock('../src/lib/app/intelOptionsBasis', { ...require('../src/lib/app/intelOptionsBasis'), latestCollectorGexRow: async () => null });
mock('../src/lib/aws/dynamoDataProvider', {});

const { __resetHubBreaker } = require('../src/lib/hubLiveOverlay');
const files = { ticker: 'src/app/api/live/ticker/route.ts', quotes: 'src/app/api/live/quotes/route.ts' };
/** 수리 전 라우트(같은 모의 위에서 돌려 «정상일 때 같은 응답»을 확인한다) */
function before(kind: keyof typeof files) {
    const file = path.join(root, files[kind]);
    const source = execFileSync('git', ['show', `46be0c482:${files[kind]}`], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
    const m: any = new Module(file + '.before.ts'); m.filename = file; m.paths = (Module as any)._nodeModulePaths(path.dirname(file));
    m._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return m.exports;
}
const now = { ticker: require('../' + files.ticker), quotes: require('../' + files.quotes) };
const old = { ticker: before('ticker'), quotes: before('quotes') };

const TODAY = '2026-12-23', PREV = '2026-12-22', PREV2 = '2026-12-21';
const row = (ticker: string, over: any = {}) => ({ ticker, day: { c: 105, h: 106, l: 99, v: 5000 }, min: { c: 105 }, prevDay: { c: 100, v: 9000 },
    lastTrade: { p: 105, t: (NOW - 20_000) * 1e6, basis: 'fair_value', source: 'equities_edge' }, todaysChangePerc: 5, _rtStale: false,
    _intrinio: { source: 'equities_edge', prevClose: 100, regularDate: TODAY, hasExtendedTrade: false }, ...over });
/** 공급사가 실패해 저장본으로 답한 행 — 체결은 어제 마감, 기준선은 그 하나 앞(= 어제 등락 +10%) */
const yesterdayRow = (ticker: string) => row(ticker, { _rtStale: true, day: { c: 100 }, min: { c: 100 }, prevDay: { c: 90.9 },
    lastTrade: { p: 100, t: T('2026-12-22T20:59:00Z') * 1e6, basis: 'trade', source: 'cboe_one_delayed' }, todaysChangePerc: 10 });
const savedRt = (date = PREV, over: any = {}) => ({ at: NOW - 3600_000, rt: { eod_close_price: 100, eod_close_date: date, last_price: 101, last_time: '2026-12-22T22:00:00Z', source: 'cboe_one_delayed', ...over } });
const hubWith = (prices: Record<string, number>, trade = NOW - 1000) => async () => ({ now: clock(), ticks: Object.fromEntries(Object.entries(prices).map(([t, p]) => [t, { p, trade, rx: trade + 200 }])) });
const batch = (rows: any[]) => async (url: string) => (url.includes('/tickers?') ? { tickers: rows } : { ticker: rows[0] });
const slow = (ms: number, rows: any[]) => async (url: string) => { await sleep(ms); return tickerVendor(rows)(url); };
const tickerVendor = (rows: any[]) => async (url: string): Promise<any> => {
    if (url.includes('/v2/snapshot/')) return batch(rows)(url);
    if (url.includes('/v2/aggs/')) return { results: [PREV, PREV2, '2026-12-18'].map((d, i) => ({ t: T(d + 'T00:00:00Z'), c: 100 - i * 9.1, v: 1000 })) };
    if (url.includes('/v1/open-close/')) return { close: 105, high: 106, low: 99 };
    return {};
};
async function call(kind: 'ticker' | 'quotes', qs: string, routes: any = now) {
    const t0 = clock();
    const res: Response = await routes[kind].GET(new NextRequest(`http://localhost/api/live/${kind}?${qs}`));
    return { ms: clock() - t0, status: res.status, body: await res.json(), cache: res.headers.get('X-Cache') };
}
function reset(at = NOW) { setNow(at); phase = 'regular'; cache.clear(); deferred.length = 0; hub = null; official = null; hubCalls = 0; __resetHubBreaker(); vendor = async () => ({}); }
let passed = 0, failed = 0;
async function test(name: string, fn: () => Promise<void>) {
    reset();
    try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e: any) { failed++; console.error('  ✗ ' + name + '\n    ' + (e.stack || e)); }
}
const near = (a: any, b: number, eps = 0.001) => assert.ok(typeof a === 'number' && Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const strip = (b: any) => JSON.parse(JSON.stringify(b, (k, v) => (['timestamp', 'lastUpdate', 'tsServer', 'seq', 'nowISO', 'latencyMs', '_goodAt', '_lastGoodAgeMs', 'calculatedAt'].includes(k) ? undefined : v)));
// 라우트는 quiet 하게
console.warn = () => {}; const log = console.log; console.log = (...a: any[]) => { if (/^\s*[✓━]|통과|^\n/.test(String(a[0]))) log(...a); };

const LG = 'flow:ticker:lastgood:v7:nochain:NVDA', RESP = 'flow:ticker:nochain:v7:NVDA';
const good = (over: any = {}) => ({ ticker: 'NVDA', name: 'NVIDIA', session: 'REG', timestampET: '12/23/2026, 11:15', tsServer: NOW - 300_000, _goodAt: NOW - 300_000,
    price: 104, changePct: 0.04, prevClose: 100, vwap: 103, vwapDate: TODAY, flow: { maxPain: 1 }, alpha: { score: 50 },
    display: { price: 104, changePctPct: 4, rsi14: 55, rsi14Date: PREV }, changesFrac: { PRE: 0.01, REG: 0.04, POST: null }, changesPct: { PRE: 1, REG: 4, POST: null },
    prices: { prePrice: 101, lastTrade: 104, postPrice: null, prevRegularClose: 100, prevPrevRegularClose: 90.9, prevChangePct: 10, regularCloseToday: null, regularDate: TODAY, high: 104.5, low: 99 },
    quote: { bid: 103.9, ask: 104.1 }, extended: { prePrice: 101, preDate: TODAY, preKind: 'close', preTime: '2026-12-23T14:29:00Z' }, baseline: { value: 100, dateET: PREV }, ...over });
/** 어제 마감 뒤 저장본 — 가격 100 · 어제 등락 +10% · 애프터 101 */
const goodYesterday = (over: any = {}) => good({ session: 'CLOSED', timestampET: '12/22/2026, 16:00', tsServer: T('2026-12-23T02:00:00Z'), _goodAt: T('2026-12-23T02:00:00Z'),
    price: 100, changePct: 0.1, prevClose: 90.9, vwap: 98, vwapDate: PREV, display: { price: 100, changePctPct: 10, rsi14: 61, rsi14Date: '2026-12-18' },
    changesPct: { PRE: null, REG: 10, POST: 1 }, prices: { postPrice: 101, prevRegularClose: 90.9, regularCloseToday: 100, regularDate: PREV, high: 102, low: 90 },
    extended: { postPrice: 101, postDate: PREV, postKind: 'close' }, baseline: { value: 90.9, dateET: PREV2 }, ...over });

(async () => {
    console.log('━━━ live/quotes ━━━');
    await test('정상: 응답이 수리 전과 같고 허브를 부르지 않는다', async () => {
        vendor = batch([row('NVDA'), row('MU')]);
        const a = await call('quotes', 'symbols=NVDA,MU,NONE'); setNow(NOW);
        const b = await call('quotes', 'symbols=NVDA,MU,NONE', old);
        assert.equal(a.body.data.NONE.error, b.body.data.NONE.error);
        assert.equal(a.body.data.NONE.price, null);
        assert.equal(a.body.data.NONE.changePercent, null);
        delete a.body.data.NONE; delete b.body.data.NONE;
        assert.deepEqual(strip(a.body), strip(b.body)); near(a.body.data.NVDA.changePercent, 5); assert.equal(hubCalls, 0);
    });
    await test('느린 공급사(30초): 약 4초에 허브 체결 + 확인된 전일 종가로 답한다', async () => {
        vendor = slow(30_000, [row('NVDA'), row('MU')]); hub = hubWith({ NVDA: 107, MU: 95 });
        cache.set('snap:NVDA', savedRt()); official = { date: PREV, close: 100, prevClose: 99 };   // MU 는 저장소의 공식 종가
        const r = await call('quotes', 'symbols=NVDA,MU');
        assert.ok(r.ms >= 3900 && r.ms < 5500, `${r.ms}ms`);
        near(r.body.data.NVDA.price, 107); near(r.body.data.NVDA.changePercent, 7); assert.equal(r.body.data.NVDA.previousClose, 100);
        near(r.body.data.MU.changePercent, -5); assert.equal(r.body.data.NVDA.regularTime, NOW - 1000); assert.equal(r.body.data.NVDA.volume, null);
        assert.equal(r.body.data.NVDA.extendedMissing, true); assert.equal(deferred.length > 0, true);
    });
    await test('전일 종가 날짜가 직전 거래일이 아니면 그 종목은 응답에 없다(0·어제 등락 없음) · 나머지는 6초에', async () => {
        vendor = slow(30_000, []); hub = hubWith({ NVDA: 107, MU: 95 });
        cache.set('snap:NVDA', savedRt()); cache.set('snap:MU', savedRt(PREV2)); official = { date: PREV2, close: 1 };
        const r = await call('quotes', 'symbols=NVDA,MU');
        assert.ok(r.ms >= 5900 && r.ms < 7800, `${r.ms}ms`); assert.deepEqual(Object.keys(r.body.data), ['NVDA']);
    });
    await test('허브가 죽었으면 15분 안의 오늘 저장 체결만 쓴다 · 그것도 없으면 공급사를 계속 기다린다', async () => {
        vendor = slow(12_000, [row('NVDA')]);
        cache.set('snap:NVDA', savedRt(PREV, { last_price: 103, last_time: '2026-12-23T16:10:00Z' }));
        const a = await call('quotes', 'symbols=NVDA'); near(a.body.data.NVDA.price, 103); near(a.body.data.NVDA.changePercent, 3); assert.ok(a.ms < 5500);
        reset(); vendor = slow(12_000, [row('NVDA')]); cache.set('snap:NVDA', savedRt());   // 마지막 체결이 어제
        const b = await call('quotes', 'symbols=NVDA'); near(b.body.data.NVDA.price, 105); assert.ok(b.ms >= 11_900);
    });
    await test('빨리 실패해 어제 저장본으로 온 행: 허브로 고친다 · 허브가 없으면 싣지 않는다 · 오늘 체결 저장본은 그대로', async () => {
        vendor = batch([yesterdayRow('NVDA'), row('MU')]); cache.set('snap:NVDA', savedRt()); hub = hubWith({ NVDA: 107 });
        const a = await call('quotes', 'symbols=NVDA,MU'); near(a.body.data.NVDA.changePercent, 7); near(a.body.data.MU.price, 105);
        __resetHubBreaker(); hub = null;
        const b = await call('quotes', 'symbols=NVDA,MU'); assert.deepEqual(Object.keys(b.body.data), ['MU']);
        vendor = batch([row('NVDA', { _rtStale: true })]);
        near((await call('quotes', 'symbols=NVDA')).body.data.NVDA.price, 105);
    });
    await test('이상 체결(전일 대비 35% 밖)·개장 전 체결은 쓰지 않는다', async () => {
        vendor = batch([yesterdayRow('NVDA')]); cache.set('snap:NVDA', savedRt());
        hub = hubWith({ NVDA: 150 }); assert.deepEqual((await call('quotes', 'symbols=NVDA')).body.data, {});
        hub = hubWith({ NVDA: 107 }, T('2026-12-23T14:00:00Z')); assert.deepEqual((await call('quotes', 'symbols=NVDA')).body.data, {});
    });
    await test('정규장 밖(프리·애프터·마감)은 마감 시간도 허브도 없다', async () => {
        for (const [p, at] of [['pre', '2026-12-23T13:00:00Z'], ['post', '2026-12-23T22:00:00Z'], ['closed', '2026-12-24T03:00:00Z']] as const) {
            reset(T(at)); phase = p; vendor = slow(9000, [row('NVDA')]); hub = hubWith({ NVDA: 107 }); cache.set('snap:NVDA', savedRt());
            const r = await call('quotes', 'symbols=NVDA'); assert.ok(r.ms >= 8900, p); assert.equal(hubCalls, 0);
        }
    });

    await test('정규장 quotes: 기준가 없음·오래된 벌크 EOD·보합 구분', async () => {
        vendor = batch([row('NVDA', { prevDay: { c: null }, todaysChangePerc: null }),
            row('MU', { _eodDate: PREV2, _eodClose: 100 }), row('AMD', { prevDay: { c: 105 } })]);
        const { data } = (await call('quotes', 'symbols=NVDA,MU,AMD')).body;
        for (const r of [data.NVDA, data.MU]) {
            assert.equal(r.price, 105);
            assert.deepEqual([r.previousClose, r.prevClose, r.changePercent, r.regChangePct, r.change], [null, null, null, null, null]);
        }
        assert.equal(data.AMD.changePercent, 0);
    });
    await test('정규장 ticker: 스냅샷 기준가가 없고 집계에도 그저께 봉만 있으면 결측', async () => {
        cache.set(LG, good());
        const load = tickerVendor([row('NVDA', { _intrinio: { regularDate: TODAY, prevClose: null }, prevDay: { c: null }, todaysChangePerc: null })]);
        vendor = async url => url.includes('/v2/aggs/') ? { results: [{ t: T(PREV2), c: 98 }] } : load(url);
        const r = (await call('ticker', 't=NVDA')).body;
        assert.equal(r.price, 105);
        assert.equal(r.display.changePctPct, null);
        assert.equal(r.changePct, null);
        assert.equal(r.changesPct.REG, null);
    });
    await test('정규장 ticker: 보합이면 캐시 등락을 되살리지 않는다', async () => {
        cache.set(LG, good());
        vendor = tickerVendor([row('NVDA', { lastTrade: { p: 100, t: NOW * 1e6 }, day: { c: 100 }, todaysChangePerc: 0 })]);
        const r = (await call('ticker', 't=NVDA')).body;
        assert.equal(r.price, 100);
        assert.equal(r.display.changePctPct, 0);
        assert.equal(r.changePct, 0);
        assert.equal(r.changesPct.REG, 0);
    });

    console.log('━━━ live/ticker ━━━');
    await test('정상: 응답·캐시 저장이 수리 전과 같고 허브를 부르지 않는다', async () => {
        vendor = tickerVendor([row('NVDA')]); cache.set(LG, good());
        const a = await call('ticker', 't=NVDA'); const ca = copy(cache.get(RESP));
        reset(); vendor = tickerVendor([row('NVDA')]); cache.set(LG, good());
        const b = await call('ticker', 't=NVDA', old);
        assert.deepEqual(strip(a.body), strip(b.body)); assert.deepEqual(strip(ca), strip(cache.get(RESP)));
        near(a.body.price, 105); assert.equal(a.body._stale, false); assert.equal(hubCalls, 0);
    });
    await test('느린 공급사 + 오늘 정상본: 약 7초에 허브 가격으로 · 새 계산은 응답 뒤 캐시에 앉는다', async () => {
        vendor = slow(9000, [row('NVDA')]); cache.set(LG, good()); cache.set('snap:NVDA', savedRt()); hub = hubWith({ NVDA: 107 });
        const r = await call('ticker', 't=NVDA'); const b = r.body;
        assert.ok(r.ms >= 6900 && r.ms < 8800, `${r.ms}ms`); assert.equal(r.cache, 'STALE');
        near(b.price, 107); near(b.display.changePctPct, 7); near(b.prices.high, 107); assert.equal(b.quote, null); assert.equal(b.timestampET, '12/23/2026, 11:19');
        assert.equal(b._stale, true); assert.equal(b._staleReason, 'vendor_deadline'); assert.ok(b._lastGoodAgeMs >= 300_000);
        assert.equal(b.extended.prePrice, 101); near(b.changesPct.PRE, 1); assert.equal(b.display.rsi14, 55); assert.equal(b.vwap, 103);
        assert.equal(cache.get(RESP), undefined, '임시 응답은 저장하지 않는다'); near(cache.get(LG).price, 104);
        await Promise.all(deferred.map((f) => f())); near(cache.get(RESP).price, 105); near(cache.get(LG).price, 105);
    });
    await test('허브가 없으면 오늘 정상본을 15분까지만 그대로 · 더 오래됐으면 새 계산을 기다린다', async () => {
        vendor = slow(12_000, [row('NVDA')]); cache.set(LG, good());
        const a = await call('ticker', 't=NVDA'); near(a.body.price, 104); near(a.body.display.changePctPct, 4); assert.equal(a.body.quote.bid, 103.9); assert.ok(a.ms < 10_000);
        reset(); vendor = slow(12_000, [row('NVDA')]); cache.set(LG, good({ timestampET: '12/23/2026, 11:00' }));
        const b = await call('ticker', 't=NVDA'); near(b.body.price, 105); assert.equal(b.cache, 'MISS');
    });
    await test('어제 정상본 + 허브 + 확인된 전일 종가: 가격·등락은 오늘 것, 어제 고저·호가·애프터·RSI 는 비운다', async () => {
        vendor = slow(12_000, [row('NVDA')]); cache.set(LG, goodYesterday()); cache.set('snap:NVDA', savedRt()); hub = hubWith({ NVDA: 97 });
        const { body: b, ms } = await call('ticker', 't=NVDA'); assert.ok(ms < 9000);
        near(b.price, 97); near(b.display.changePctPct, -3); near(b.changesPct.REG, -3); assert.equal(b.prevClose, 100); assert.equal(b.session, 'REG');
        for (const v of [b.prices.high, b.prices.low, b.prices.postPrice, b.prices.regularCloseToday, b.quote, b.extended.postPrice, b.extended.prePrice, b.changesPct.POST, b.display.rsi14]) assert.equal(v, null);
        assert.equal(b.vwapDate, PREV); assert.equal(b.baseline.dateET, PREV);
    });
    await test('어제 정상본은 허브가 없거나 전일 종가 날짜가 틀리면 쓰지 않는다(새 계산을 기다린다)', async () => {
        for (const setup of [() => { hub = null; cache.set('snap:NVDA', savedRt()); }, () => { hub = hubWith({ NVDA: 97 }); cache.set('snap:NVDA', savedRt(PREV2)); }]) {
            reset(); vendor = slow(12_000, [row('NVDA')]); cache.set(LG, goodYesterday()); setup();
            const r = await call('ticker', 't=NVDA'); near(r.body.price, 105); assert.equal(r.cache, 'MISS');
        }
    });
    await test('날짜 필드만 오늘인 병합본(계산 시각은 어제)·체결 시각이 어제인 저장본은 오늘 정상본으로 보지 않는다', async () => {
        for (const over of [{ _goodAt: T('2026-12-22T19:00:00Z') }, { timestampET: '12/22/2026, 15:59' }]) {
            reset(); vendor = slow(12_000, [row('NVDA')]); cache.set(LG, good(over));
            assert.equal((await call('ticker', 't=NVDA')).cache, 'MISS');
        }
    });
    await test('정상본이 없으면 예전처럼 새 계산을 기다린다', async () => {
        vendor = slow(12_000, [row('NVDA')]); hub = hubWith({ NVDA: 107 }); cache.set('snap:NVDA', savedRt());
        const r = await call('ticker', 't=NVDA'); near(r.body.price, 105); assert.ok(r.ms >= 11_900);
    });
    await test('빨리 실패해 어제 저장본 스냅샷이 온 경우: 허브로 고친다 · 못 고치면 가격을 비우고 캐시에 넣지 않는다', async () => {
        vendor = tickerVendor([yesterdayRow('NVDA')]); cache.set('snap:NVDA', savedRt()); hub = hubWith({ NVDA: 107 }); cache.set(LG, goodYesterday());
        const a = await call('ticker', 't=NVDA'); near(a.body.price, 107); near(a.body.display.changePctPct, 7);
        assert.equal(a.body.prices.high, null, '어제 고가를 오늘 고가로 내지 않는다'); assert.equal(a.body.quote, null);
        reset(); vendor = tickerVendor([yesterdayRow('NVDA')]); cache.set('snap:NVDA', savedRt()); cache.set(LG, goodYesterday());
        const b = await call('ticker', 't=NVDA'); assert.equal(b.body.price, null); assert.equal(b.body.display.changePctPct, null); assert.equal(cache.get(RESP), undefined); near(cache.get(LG).price, 100);
        assert.equal(b.body.prices.prevRegularClose, 100, '일봉의 직전 거래일 종가'); assert.equal(b.body.quote, null); assert.equal(b.body.vwapDate, PREV, '날짜가 붙은 VWAP 은 남는다');
    });
    await test('정규장 밖은 마감 시간 없이 예전 그대로 기다린다', async () => {
        reset(T('2026-12-23T22:00:00Z')); phase = 'post'; vendor = slow(9000, [row('NVDA')]); cache.set(LG, good()); hub = hubWith({ NVDA: 107 });
        const r = await call('ticker', 't=NVDA'); assert.equal(r.cache, 'MISS'); assert.ok(r.ms >= 8900); assert.equal(hubCalls, 0);
    });
    log(`\nvendorSlow1224: ${passed} 통과, ${failed} 실패`);
    process.exit(failed ? 1 : 0);
})();
