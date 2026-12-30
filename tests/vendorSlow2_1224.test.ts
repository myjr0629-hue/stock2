/**
 * 정규장에 공급사 REST 가 느릴 때 watchlist/batch · intel/fast · live/related, 그리고 대기열·공급사 시간 계측 (2026-12-24)
 * 실행: node --max-old-space-size=1536 -r ./scripts/offline-test-preload.cjs -r ./scripts/offline-test-typescript.cjs tests/vendorSlow2_1224.test.ts
 * 지키는 것: 몇 초 안에 답한다 · 못 확인한 종목은 0·어제 등락을 내지 않는다 · 온전하지 않은 계산을 저장하지 않는다 · 정상일 때와 정규장 밖은 수리 전과 같다.
 * 실제 라우트·서비스·regularRescue·달력을 돌린다. 네트워크·저장소만 모의하고 시계는 100배 빠르게 간다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(__dirname, '..');
const BASE = 'b23e6045a';   // 이 수리 직전 판
const SPEED = 100;
const realTimeout = globalThis.setTimeout;
(globalThis as any).setTimeout = (fn: any, ms = 0, ...a: any[]) => realTimeout(fn, ms / SPEED, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RealDate = Date;
const T = (s: string) => RealDate.parse(s);
const NOW = T('2026-12-23T16:20:00Z');            // 수 11:20 ET 정규장 · 직전 거래일 12/22
const TODAY = '2026-12-23', PREV = '2026-12-22', PREV2 = '2026-12-21';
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
let vendor: (url: string, params?: any) => Promise<any>;
let vendorCalls: string[] = [];
let hub: Record<string, number> | null = null;
let hubCalls = 0, warmed = 0, liquiditySlow = false;
let analysis: Record<string, any> = {};
let unified: any = null;
const written: Array<[string, any]> = [];
const deferred: Array<() => Promise<any>> = [];
(globalThis as any).fetch = async (url?: any) => {
    // 종가 묶음(eodSnapshot)을 먼저 읽어 두는 것은 가격 허브 호출이 아니다(12/30)
    if (String(url).includes('eod%3Asnapshot')) throw new Error('no eod snapshot');
    hubCalls++; if (!hub) throw new Error('hub down');
    return { ok: true, json: async () => ({ now: clock(), ticks: Object.fromEntries(Object.entries(hub!).map(([t, p]) => [t, { p, trade: clock() - 1000, rx: clock() - 800 }])) }) };
};
function mock(name: string, exports: any) {
    const p = require.resolve(name);
    require.cache[p] = { id: p, filename: p, loaded: true, exports } as any;
}
const { NextRequest, NextResponse } = require('next/server');
mock('next/server', { NextRequest, NextResponse, after: (fn: any) => { deferred.push(typeof fn === 'function' ? fn : async () => fn); } });
const S = '../src/services/', L = '../src/lib/';
const metrics = async () => new Map();
mock(S + 'redisClient', { getFromCache: async (k: string) => copy(cache.get(k) ?? null), mgetFromCache: async (ks: string[]) => ks.map((k) => copy(cache.get(k) ?? null)),
    setInCache: async (k: string, v: any) => { cache.set(k, copy(v)); return true; } });
mock(S + 'intrinioClient', { SNAP_LAST_GOOD_PREFIX: 'snap:', peekOfficialSessionClose: async () => null, getLastExtendedTradeIntrinio: async () => null, lastIntrinioFailure: () => null,
    sessionAwareLiquidity: async () => { if (liquiditySlow) await sleep(60_000); return { liquidityScore: 50, spreadPct: 0.1 }; } });
mock(S + 'massiveClient', { CACHE_POLICY: { LIVE: 'live' }, fetchMassive: (url: string, params: any) => { vendorCalls.push(url); return vendor(url, params); } });
mock(S + 'marketStatusProvider', { getMarketStatusSSOT: async () => ({ session: phase, isHoliday: false }) });
const optionLoads: string[] = [], patched: any[] = [];
const slowOptions = async (): Promise<any> => { await sleep(60_000); return null; };
let loadOptions = slowOptions;
mock(S + 'optionMetricsService', { completeOptionBasis: () => null, editionLevels: () => null, readOptionMetrics: metrics });
mock(S + 'optionAlphaService', { readOptionAlpha: async (_t: any, _m: any, fb: Map<string, any>) => new Map([...fb].map(([k, v]) => [k, v.alphaSnapshot ?? null])) });
mock(S + 'stockApi', { getOptionsData: async (t: string) => { optionLoads.push(t); return loadOptions(); } });
mock(S + 'alphaEngine', { calculateAlphaScore: (i: any) => ({ score: i.changePct, grade: 'B', action: 'HOLD', dataCompleteness: 90, triggerCodes: [], pillars: Object.fromEntries(['momentum', 'structure', 'flow', 'regime', 'catalyst'].map((k) => [k, { score: 1 }])) }),
    calculateWhaleIndex: () => 0, computeImpliedMovePct: () => null, computeIVSkew: () => 0.5 });
mock(S + 'structureService', { getStructureData: async () => null, prefetchLevelsForExit: () => async () => new Map(), levelsForExit: metrics, applyLevelsToRealtime: () => {} });
mock(S + 'analysisCache', { getAnalysisCacheForTickers: async () => copy(analysis), writeAnalysisCache: async (t: string, v: any) => { written.push([t, copy(v)]); }, patchAnalysisCache: async (t: string, v: any) => { patched.push([t, copy(v)]); return true; } });
mock(S + 'macroHubProvider', { getMacroSnapshotSSOT: async () => ({}) });
mock(S + 'realtimeMetricsService', { fetchTradeData: async () => null, fetchShortVolumeData: async () => null });
mock(S + 'impliedMoveService', { impliedMoveOfStructure: async () => null, peekStoredStructure: async () => null });
mock(S + 'darkPool', { getDarkPoolBatch: async () => ({}) });
mock(S + 'lastSession', { reconstructLastSession: async () => ({}) });
mock(S + 'xsScores', { xsSnapshotOverride: (_t: string, a: any) => a });
mock(S + 'lastKnownAlpha', { overlayIntelAlpha: async () => {} });
mock(S + 'centralDataHub', { CentralDataHub: { getMarketStatus: async () => ({ session: phase }) } });
mock(L + 'aws/historyMiddleware', { recordAlphaDaily: () => {} });
let PEER = 'GOOGL';
mock(L + 'aws/dynamoDataProvider', { getLatestFlow: async () => null, getRelatedData: async () => ({ tickers: ['NVDA', 'MU', PEER, 'AMD'] }) });
mock(L + 'aws/unifiedCacheProvider', { getUnifiedCache: async () => copy(unified) });
mock(L + 'app/intelOptionsBasis', { ...require(L + 'app/intelOptionsBasis'), latestCollectorGexRow: async () => null });
mock(L + 'intrinioMeter', { note429: () => {}, upstashMeterStore: { setNxEx: async () => false } });
mock(L + 'intrinioCallMeter', { noteCall: () => {}, noteEvent: () => {}, flushCallMeterNow: async () => {} });
mock(L + 'intelFastGovernor', { decideBackground: async () => ({ run: true }), governorOff: async () => false });
mock(L + 'cache/staleLock', { tryBackgroundLock: async () => true, releaseBackgroundLock: async () => {}, ageSec: (ms: number) => Math.round(ms / 1000) });
mock('../src/app/api/live/ticker/route', { GET: async () => { warmed++; return NextResponse.json({}); } });

const { __resetHubBreaker } = require(L + 'hubLiveOverlay');
const files = { batch: 'src/services/watchlistBatchService.ts', intel: 'src/app/api/intel/fast/route.ts', related: 'src/app/api/live/related/route.ts' };
function before(rel: string) {
    const file = path.join(root, rel);
    const source = execFileSync('git', ['show', `${BASE}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 });
    const m: any = new Module(file + '.before.ts'); m.filename = file; m.paths = (Module as any)._nodeModulePaths(path.dirname(file));
    m._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return m.exports;
}
const now = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, require('../' + f)])) as any;
const old = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, before(f)])) as any;

const row = (ticker: string, over: any = {}) => ({ ticker, day: { c: 105, h: 106, l: 99, v: 5000 }, min: { c: 105 }, prevDay: { c: 100, v: 9000 },
    lastTrade: { p: 105, t: (NOW - 20_000) * 1e6, basis: 'fair_value', source: 'equities_edge' }, todaysChangePerc: 5, _rtStale: false,
    _intrinio: { source: 'equities_edge', prevClose: 100, regularDate: TODAY, hasExtendedTrade: false }, ...over });
/** 공급사가 실패해 저장본으로 답한 행 — 체결은 어제 마감, 기준선은 그 하나 앞(= 어제 등락 +10%) */
const yesterdayRow = (ticker: string) => row(ticker, { _rtStale: true, day: { c: 100 }, min: { c: 100 }, prevDay: { c: 90.9 },
    lastTrade: { p: 100, t: T('2026-12-22T20:59:00Z') * 1e6, basis: 'trade', source: 'cboe_one_delayed' }, todaysChangePerc: 10 });
const known = (...ts2: string[]) => ts2.forEach((t) => cache.set('snap:' + t, { at: NOW, rt: { eod_close_price: 100, eod_close_date: PREV, last_price: 101, last_time: '2026-12-22T22:00:00Z' } }));
/** 종목별 응답 시간(ms). 표에 없으면 바로. 묶음은 가장 느린 종목에 맞춰 온다 */
const vendorOf = (rows: any[], delay: Record<string, number> | number = 0) => async (url: string, params?: any) => {
    const ms = (t: string) => (typeof delay === 'number' ? delay : delay[t] ?? 0);
    if (url.includes('/v2/aggs/')) { await sleep(ms(url.split('/')[4])); return { results: Array.from({ length: 25 }, (_, i) => ({ t: T(PREV2 + 'T05:00:00Z') - (24 - i) * 86400000, c: 90 + i, v: 10 })) }; }
    if (url.includes('/v1/indicators/')) { await sleep(ms(url.split('/')[4])); return {}; }
    const one = /\/tickers\/([A-Z]+)$/.exec(url)?.[1];
    if (one) { await sleep(ms(one)); return { ticker: rows.find((r) => r.ticker === one) }; }
    const want = params.tickers.split(','); await sleep(Math.max(...want.map(ms)));
    return { tickers: rows.filter((r) => want.includes(r.ticker)) };
};
const cachedAnalysis = (over: any = {}) => ({ sparkline: [98, 99, 100], ivSkew: 0.1, gex: 1, pcr: 1, netPremium: 5, maxPain: 100, squeezeScore: 1, callWall: 110, putFloor: 90, rsi: 55, alphaSnapshot: { score: 61, grade: 'B' }, ...over });

async function batch(tickers: string[], mode: string, mod: any = now) { const t0 = clock(); const p = await mod.batch.processWatchlistBatch(tickers, mode); return { ms: clock() - t0, rows: Object.fromEntries(p.results.map((r: any) => [r.ticker, r])) as any, p }; }
async function intel(qs = '', mod: any = now) { const t0 = clock(); const res: Response = await mod.intel.GET(new NextRequest(`http://localhost/api/intel/fast?sector=m7${qs}`)); const body = await res.json(); return { ms: clock() - t0, body, rows: Object.fromEntries(body.data.map((r: any) => [r.ticker, r])) as any }; }
async function related(mod: any = now) { const t0 = clock(); const body = await (await mod.related.GET(new NextRequest('http://localhost/api/live/related?t=AAPL'))).json(); return { ms: clock() - t0, body, rows: Object.fromEntries(body.topRelated.map((r: any) => [r.ticker, r])) as any }; }
function reset(at = NOW, p = 'regular') { setNow(at); phase = p; cache.clear(); deferred.length = 0; written.length = 0; vendorCalls = []; hub = null; hubCalls = 0; warmed = 0; liquiditySlow = false; analysis = {}; unified = null; __resetHubBreaker(); vendor = async () => ({}); }
let passed = 0, failed = 0;
async function test(name: string, fn: () => Promise<void>) { reset(); try { await fn(); passed++; log('  ✓ ' + name); } catch (e: any) { failed++; log('  ✗ ' + name + '\n    ' + (e.stack || e)); } }
const near = (a: any, b: number, eps = 0.001) => assert.ok(typeof a === 'number' && Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const within = (ms: number, lo: number, hi: number) => assert.ok(ms >= lo && ms < hi, `${ms}ms ∉ [${lo}, ${hi})`);
const VOLATILE = ['capturedAt', 'elapsed', 'elapsedMs', 'serverMs', 'computedAt', 'at', 'levelsWaitMs', 'ms', 'importMs', 'timestamp', 'cacheAgeSec'];
const strip = (b: any) => JSON.parse(JSON.stringify(b, (k, v) => (VOLATILE.includes(k) ? undefined : v)));
const log = console.log; console.log = console.warn = () => {};
const M7 = ['AAPL', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA'];

(async () => {
    log('━━━ watchlist/batch ━━━');
    await test('정상·정규장 밖: 네 가지 방식 모두 수리 전과 같은 응답·저장, 허브 호출 0', async () => {
        for (const [at, p] of [[NOW, 'regular'], [T('2026-12-23T13:00:00Z'), 'pre'], [T('2026-12-23T22:00:00Z'), 'post'], [T('2026-12-24T03:00:00Z'), 'closed']] as const) {
            for (const mode of ['price', 'price-dp', 'ssr', 'full']) {
                const run = async (mod: any) => { reset(at, p); analysis = { NVDA: cachedAnalysis() }; vendor = vendorOf([row('NVDA'), row('MU')]); const r = await batch(['NVDA', 'MU'], mode, mod); await sleep(50); return { out: strip(r.p), w: strip(written), hubCalls }; };
                const a = await run(now), b = await run(old);
                assert.deepEqual(a, b, `${p} ${mode}`); assert.equal(a.hubCalls, 0);
            }
        }
    });
    await test('느린 공급사(30초): price 는 약 4초에 허브 체결 + 확인된 전일 종가로 답한다', async () => {
        vendor = vendorOf([row('NVDA'), row('MU')], 30_000); hub = { NVDA: 107, MU: 95 }; known('NVDA', 'MU'); analysis = { NVDA: cachedAnalysis() };
        const r = await batch(['NVDA', 'MU'], 'price'); within(r.ms, 3900, 5600);
        near(r.rows.NVDA.realtime.price, 107); near(r.rows.NVDA.realtime.changePct, 7); near(r.rows.MU.realtime.changePct, -5);
        assert.equal(r.rows.NVDA.realtime.volume, null); assert.equal(r.rows.NVDA.realtime.missingFields, undefined); assert.equal(r.rows.NVDA.realtime.maxPain, 100); assert.ok(deferred.length > 0);
    });
    await test('확인 못 한 종목: 6초에 가격·등락 null + 표식(0 아님) · 옵션 지표는 그대로', async () => {
        vendor = vendorOf([], 30_000); hub = { NVDA: 107, MU: 95 }; known('NVDA'); analysis = { NVDA: cachedAnalysis(), MU: cachedAnalysis() };
        const r = await batch(['NVDA', 'MU'], 'price'); within(r.ms, 5900, 7600); near(r.rows.NVDA.realtime.price, 107);
        const mu = r.rows.MU.realtime; assert.equal(mu.price, null); assert.equal(mu.changePct, null); assert.deepEqual(mu.missingFields, ['price', 'changePct']); assert.equal(mu.maxPain, 100);
    });
    await test('빨리 실패해 어제 저장본으로 온 행: 허브로 고치고, 허브가 없으면 null(어제 +10% 아님)', async () => {
        vendor = vendorOf([yesterdayRow('NVDA'), row('MU')]); known('NVDA'); hub = { NVDA: 107 };
        near((await batch(['NVDA', 'MU'], 'price')).rows.NVDA.realtime.changePct, 7);
        __resetHubBreaker(); hub = null;
        const b = await batch(['NVDA', 'MU'], 'price'); assert.equal(b.rows.NVDA.realtime.changePct, null); near(b.rows.MU.realtime.changePct, 5);
        near((await batch(['NVDA'], 'price', old)).rows.NVDA.realtime.changePct, 10.01, 0.01);   // 수리 전에는 어제 등락이 나갔다
    });
    await test('가격 전용: IV 스큐가 빈 저장본도 옵션 체인을 기다리지 않는다 · 응답 뒤 그 칸만 채운다 · 10분에 한 번 · full 은 기다린다', async () => {
        const setup = () => { reset(); optionLoads.length = patched.length = 0; vendor = vendorOf([row('TSLA')]); known('TSLA'); analysis = { TSLA: cachedAnalysis({ ivSkew: null }) }; };
        setup(); assert.ok((await batch(['TSLA'], 'price', old)).ms > 19_000, '수리 전에는 20초 상한까지 기다렸다');
        setup(); loadOptions = async () => { await sleep(9000); return { rawContracts: [{}] }; };
        const r = await batch(['TSLA'], 'price'); within(r.ms, 0, 1500); near(r.rows.TSLA.realtime.changePct, 5); assert.equal(r.rows.TSLA.realtime.ivSkew, null);
        await sleep(9500); assert.deepEqual(patched, [['TSLA', { ivSkew: 0.5 }]]); assert.equal(written.length, 0); assert.equal(optionLoads.length, 1);
        await batch(['TSLA'], 'price'); assert.equal(optionLoads.length, 1);
        setup(); const f = await batch(['TSLA'], 'full'); within(f.ms, 8500, 14_000); assert.equal(f.rows.TSLA.realtime.ivSkew, 0.5);
        loadOptions = slowOptions;
    });
    await test('full: 일봉·옵션·유동성까지 느려도 약 8초 안 · 못 확인한 가격으로 점수를 만들거나 저장하지 않는다', async () => {
        vendor = vendorOf([], 60_000); hub = { NVDA: 107 }; known('NVDA'); liquiditySlow = true; unified = { structure: { netGex: 5 } };
        analysis = { NVDA: cachedAnalysis({ sparkline: [], ivSkew: null }), MU: cachedAnalysis() };
        const r = await batch(['NVDA', 'MU', 'AMD'], 'full'); within(r.ms, 6000, 10_000); await sleep(50);
        near(r.rows.NVDA.alphaSnapshot.score, 7); assert.equal(r.rows.MU.alphaSnapshot.score, 61); assert.equal(r.rows.MU.realtime.price, null); assert.equal(r.rows.AMD.alphaSnapshot, null);
        assert.deepEqual([...new Set(written.map(([t]) => t))], ['NVDA']);
    });
    await test('full·처음 보는 종목: 일봉이 안 오면 오류 행(화면은 이전 값) · 오면 온전한 행', async () => {
        vendor = vendorOf([], 60_000); known('MU'); hub = { MU: 95 };
        const r = await batch(['MU'], 'full'); within(r.ms, 4000, 11_500); assert.ok(r.rows.MU.error); assert.equal(written.length, 0);
        reset(); known('MU'); hub = { MU: 95 }; vendor = async (u: string, p: any) => vendorOf([row('MU')], u.includes('/snapshot/') ? 30_000 : 0)(u, p);
        const b = await batch(['MU'], 'full'); near(b.rows.MU.realtime.changePct, -5); assert.ok(b.rows.MU.realtime.sparkline.length > 0);
        assert.ok(!vendorCalls.some((u) => u.endsWith('/tickers/MU')), '만든 스냅샷이 있으면 같은 것을 다시 묻지 않는다');
    });

    log('━━━ intel/fast ━━━');
    const KEY = require(L + 'cache/intelFastCache').intelFastKey('m7');
    const strip2 = (r: any) => strip(r.body);
    await test('정상·정규장 밖: 수리 전과 같은 응답·저장, 허브 호출 0', async () => {
        for (const [at, p] of [[NOW, 'regular'], [T('2026-12-23T13:00:00Z'), 'pre'], [T('2026-12-23T22:00:00Z'), 'post'], [T('2026-12-24T03:00:00Z'), 'closed']] as const) for (const qs of ['', '&app=1']) {
            const run = async (mod: any) => { reset(at, p); vendor = vendorOf(M7.map((t) => row(t))); return { out: strip2(await intel(qs, mod)), c: strip([...cache]), hubCalls, warmed }; };
            const a = await run(now), b = await run(old); assert.deepEqual(a, b, p + qs); assert.equal(a.hubCalls, 0);
        }
    });
    await test('느린 공급사: 약 4초에 오늘 값 · 데우기를 건너뛴다 · 저장본에 앉는다', async () => {
        vendor = vendorOf([], 30_000); known(...M7); hub = Object.fromEntries(M7.map((t, i) => [t, 101 + i]));
        const r = await intel(); within(r.ms, 3900, 6500); near(r.rows.NVDA.changePct, 2); near(r.rows.TSLA.price, 107);
        assert.equal(r.body.data[0].ticker, 'TSLA'); assert.equal(warmed, 0); assert.equal(r.body.meta.unverified, undefined); near(cache.get(KEY).body.data[0].price, 107);
    });
    await test('확인 못 한 종목: 같은 정규장 저장본(10분 안)의 가격을 잇고, 이어 붙여도 나이는 늘지 않는다', async () => {
        const C = require(L + 'cache/intelFastCache');
        const env = (at: number, over: any = {}) => ({ at, phase: `${TODAY}:reg`, body: { success: true, data: [{ ticker: 'META', price: 104, changePct: 4, prevClose: 100, volume: 7, rsi: 50 }] }, ...over });
        const slowAll = () => { vendor = vendorOf([], 30_000); known(...M7.filter((t) => t !== 'META')); hub = Object.fromEntries(M7.map((t) => [t, 102])); };
        slowAll(); cache.set(KEY, env(NOW - 200_000));
        const r = await intel('&refresh=1'); near(r.rows.META.price, 104); near(r.rows.META.changePct, 4); assert.equal(r.rows.META.missingFields?.includes('changePct') ?? false, false);
        assert.equal(cache.get(KEY).priceAt.META, NOW - 200_000);
        for (const bad of [env(NOW - 11 * 60_000), env(NOW - 1000, { phase: `${TODAY}:pre` }), env(NOW - 1000, { priceAt: { META: NOW - 11 * 60_000 } }), null]) {
            reset(); slowAll(); if (bad) cache.set(KEY, bad);
            const x = await intel('&refresh=1'); assert.equal(x.rows.META.price, 0); assert.ok(x.rows.META.missingFields.includes('changePct')); near(x.rows.NVDA.price, 102);
        }
        assert.equal(C.carryPrices({ meta: {}, data: [] }, env(NOW), `${TODAY}:reg`, NOW, 1e9), null);
    });
    await test('어제 저장본으로 온 행은 오늘 등락으로 나가지 않는다', async () => {
        vendor = vendorOf(M7.map((t) => (t === 'NVDA' ? yesterdayRow(t) : row(t))));
        const r = await intel(); assert.equal(r.rows.NVDA.price, 0); assert.ok(r.rows.NVDA.missingFields.includes('changePct')); near(r.rows.AAPL.changePct, 5);
        reset(); vendor = vendorOf(M7.map((t) => (t === 'NVDA' ? yesterdayRow(t) : row(t)))); near((await intel('', old)).rows.NVDA.changePct, 10);
    });

    log('━━━ live/related ━━━');
    await test('정상·정규장 밖: 수리 전과 같은 응답', async () => {
        for (const [at, p] of [[NOW, 'regular'], [T('2026-12-23T22:00:00Z'), 'post'], [T('2026-12-24T03:00:00Z'), 'closed']] as const) {
            const run = async (mod: any) => { reset(at, p); vendor = vendorOf(['NVDA', 'MU', 'GOOGL', 'AMD'].map((t) => row(t))); return (await related(mod)).body; };
            assert.deepEqual(await run(now), await run(old), p);
        }
    });
    await test('일부만 느림: 온 종목은 공급사 값, 안 온 종목은 허브 값, 확인 못 하면 3초에 결측', async () => {
        vendor = vendorOf(['NVDA', 'MU', 'GOOGL', 'AMD'].map((t) => row(t)), { MU: 30_000, GOOGL: 30_000 }); known('MU'); hub = { MU: 95, GOOGL: 90 };
        const r = await related(); within(r.ms, 2900, 3900); near(r.rows.NVDA.price, 105); near(r.rows.MU.change, -5); assert.equal(r.rows.MU.session, TODAY); assert.ok(r.rows.MU.asOf > NOW - 5000);
        assert.deepEqual(r.rows.GOOGL, { ticker: 'GOOGL', price: null, change: null, logo: null, prevClose: null });
        // GOOG 는 자기 가격 — GOOGL 값을 이름만 바꿔 싣지 않는다(12/24)
        PEER = 'GOOG'; reset(); vendor = vendorOf([row('NVDA'), row('MU'), row('GOOG', { lastTrade: { ...row('GOOG').lastTrade, p: 91 } }), row('GOOGL'), row('AMD')]);
        assert.equal((await related()).rows.GOOG.price, 91); PEER = 'GOOGL';
        reset(); vendor = vendorOf(['NVDA', 'MU', 'GOOGL', 'AMD'].map((t) => row(t)), { MU: 30_000 }); assert.equal((await related(old)).rows.NVDA.price, 0, '수리 전: 하나가 늦으면 넷 다 0');
    });
    await test('어제 저장본·일봉으로 어제 등락을 만들지 않는다', async () => {
        vendor = vendorOf([yesterdayRow('NVDA'), row('MU'), row('GOOGL')]);
        const r = await related(); assert.equal(r.rows.NVDA.price, null); assert.equal(r.rows.AMD.price, null); near(r.rows.MU.price, 105); assert.ok(!vendorCalls.some((u) => u.includes('/v2/aggs/')));
    });

    await test('정규장 기준가 누락과 보합, 장외 일부 시간 초과도 종목별로 구별한다', async () => {
        const rows = [row('NVDA', { prevDay: { c: null }, todaysChangePerc: null }), row('MU', { prevDay: { c: 105 } }), row('GOOGL'), row('AMD')];
        vendor = vendorOf(rows);
        const r = await related();
        assert.equal(r.rows.NVDA.price, 105); assert.equal(r.rows.NVDA.change, null); assert.equal(r.rows.MU.change, 0);
        reset(T('2026-12-23T22:00:00Z'), 'post');
        vendor = vendorOf(rows, { AMD: 30000 });
        const x = await related();
        near(x.rows.MU.price, 105); assert.equal(x.rows.AMD.price, null); assert.equal(x.rows.AMD.change, null);
    });

    log('━━━ 대기열·공급사 시간 계측(실제 intrinioClient) ━━━');
    const lines: string[] = [];
    const client = () => {
        const p = require.resolve(S + 'intrinioClient'); const kept = require.cache[p]; delete require.cache[p];
        const c = require(S + 'intrinioClient'); require.cache[p] = kept; return c;
    };
    process.env.INTRINIO_API_KEY = 'SECRET-TEST-KEY';
    let latency = 1400, sent = 0;
    const realFetch = globalThis.fetch;
    const useVendorFetch = () => { sent = 0; lines.length = 0; console.warn = (...a: any[]) => { if (a[0] === '[intrinio-slow]') lines.push(a.join(' ')); };
        (globalThis as any).fetch = async (url: string) => { sent++; await sleep(latency);
            return { ok: true, status: 200, json: async () => (url.includes('/realtime') ? { last_price: 105, last_time: new Date(clock()).toISOString(), eod_close_price: 100, eod_close_date: PREV, source: 'equities_edge' } : { stock_prices: [{ date: PREV, close: 100 }, { date: PREV2, close: 99 }] }) }; }; };
    const names = Array.from({ length: 30 }, (_, i) => 'T' + String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
    await test('공급사 1.4초·30종목 = 90콜 ÷ 동시 4 → 약 30초. 기다린 시간은 대기열이고, 줄에 종목·키가 없다', async () => {
        useVendorFetch(); latency = 1400; const c = client();
        const t0 = clock(); await c.getFullMarketSnapshotIntrinio(names); const ms = clock() - t0;
        log(`      30종목 ${Math.round(ms / 100) / 10}초 · 호출 ${sent}`); assert.equal(sent, 90); within(ms, 28_000, 50_000);
        assert.equal(lines.length, 1, '1분에 한 줄'); assert.ok(!/SECRET|api_key|TAA|T[A-Z]{2}\b/.test(lines[0].replace('[intrinio-slow]', '')), lines[0]);
        const j = JSON.parse(lines[0].slice(lines[0].indexOf('{'))); assert.ok(j.queueMs >= 10_000 && j.vendorMs < 3000, lines[0]); assert.match(j.kind, /^securities\/\*\/prices/); assert.equal(j.limit, 4); assert.ok(j.all.queueAvg > j.all.vendorAvg && j.all.calls > 20);
        log('      ' + lines[0]);
    });
    await test('응답을 먼저 보낸 뒤 남은 조회도 대기열을 막는다: 다음 1종목이 그만큼 기다린다', async () => {
        useVendorFetch(); latency = 1400; const c = client();
        const rest = c.getFullMarketSnapshotIntrinio(names); await sleep(4000);
        const t0 = clock(); await c.getTickerSnapshot('NVDA'); const ms = clock() - t0; await rest;
        log(`      뒤따른 1종목 ${Math.round(ms / 100) / 10}초`); assert.ok(ms > 15_000, `${ms}`);
        cache.clear(); const d = client(); const t1 = clock(); await d.getTickerSnapshot('NVDA'); within(clock() - t1, 2700, 5000);
    });
    await test('빠르면 남기지 않는다 · 공급사가 느리면 vendorMs 로 드러난다', async () => {
        useVendorFetch(); latency = 200; await client().getTickerSnapshot('NVDA'); assert.equal(lines.length, 0);
        cache.clear(); latency = 5000; await client().getTickerSnapshot('NVDA'); assert.equal(lines.length, 1);
        const j = JSON.parse(lines[0].slice(lines[0].indexOf('{'))); assert.ok(j.vendorMs >= 4900 && j.queueMs < 500, lines[0]);
    });
    (globalThis as any).fetch = realFetch;
    log(`\nvendorSlow2_1224: 통과 ${passed} · 실패 ${failed}`);
    process.exit(failed ? 1 : 0);
})();
