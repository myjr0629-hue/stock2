// Offline only. ts-node --transpile-only -r tsconfig-paths/register (CommonJS, node resolution).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import * as display from '../src/utils/calcPriceDisplay';
import { nightWindow, isNightPrint } from '../src/lib/nightQuote';
import { liveDisplay } from '../src/utils/liveQuote';

const base = { nightClose: { price: 100, date: '2026-12-04' }, session: 'CLOSED', livePrice: 100, regularCloseToday: 100, prevRegularClose: 80, extended: { postPrice: 101 } };
const night = { price: 102, time: '2026-12-06T21:00:00-05:00' };
const at = (s: string) => Date.parse(s);
let now = at('2026-12-06T21:05:00-05:00');
Date.now = () => now;
const calc = display.calcPriceDisplay;
const source = (path: string) => fs.readFileSync(path, 'utf8');
const transpile = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;

function mainDisplay() {
    const old = execFileSync('git', ['show', 'origin/main:src/utils/calcPriceDisplay.ts'], { encoding: 'utf8' });
    const exports: any = {};
    vm.runInNewContext(transpile(old), { exports });
    return exports.calcPriceDisplay;
}
const baseline = mainDisplay();
function compareBaseline() {
    let count = 0;
    for (const session of ['CLOSED', 'PRE', 'POST', 'REG', 'RTH', 'MARKET', 'PRE_CLOSE', '']) {
        for (const liveExtLabel of ['', 'PRE', 'POST', 'POST (CLOSED)', 'PRE CLOSE', 'NIGHT']) {
            for (const price of [null, 0, 100, 102]) {
                for (const extended of [null, { prePrice: 85 }, { postPrice: 101 }, { prevPostPrice: 93 }]) {
                    const row = { ...base, session, liveExtLabel, liveExtPrice: price, extended };
                    assert.equal(JSON.stringify(calc(row)), JSON.stringify(baseline(row)));
                    count++;
                }
            }
        }
    }
    console.log('calcPriceDisplay baseline byte comparisons:', count);
}

function boundaries() {
    for (const [date, active] of [
        ['2026-12-06T20:59:59-05:00', false], ['2026-12-06T21:00:00-05:00', true],
        ['2026-12-06T21:05:00-05:00', true], ['2026-12-07T03:59:00-05:00', true],
        ['2026-12-07T04:01:00-05:00', true], ['2026-12-07T09:29:59-05:00', true],
        ['2026-12-07T09:30:00-05:00', false], ['2026-12-07T09:31:00-05:00', false],
        ['2026-12-11T21:05:00-05:00', false], ['2026-12-24T21:05:00-05:00', false],
        ['2026-03-08T01:59:00-05:00', false], ['2026-11-01T01:30:00-04:00', false],
        ['2026-11-01T01:30:00-05:00', false],
    ] as const) assert.equal(!!nightWindow(at(date)), active, date);
    for (const [date, utc] of [['2026-03-08T21:05:00-04:00', '2026-03-09T01:00:00Z'], ['2026-11-01T21:05:00-05:00', '2026-11-02T02:00:00Z']]) {
        assert.equal(nightWindow(at(date))!.start, at(utc));
    }
    const w = nightWindow(now)!;
    for (const q of [{ ...night, time: '2026-12-06T21:05:01-05:00' }, { ...night, time: '2026-12-05T21:05:00-05:00' },
        { ...night, time: '' }, { ...night, time: '2026-12-07' }, { ...night, price: 0 }]) assert.equal(isNightPrint(q, w, now), false);
    assert.equal(calc(base, night).activeExtPct, 2);
    now = at('2026-12-07T04:01:00-05:00');
    const pre = { ...base, session: 'PRE', prevRegularClose: 100, regularCloseToday: 0 };
    assert.equal(calc(pre, night).activeExtLabel, 'NIGHT');
    const time = '2026-12-07T04:00:00-05:00';
    const matching = { ...pre, liveExtPrice: 103, liveExtLabel: 'PRE', liveExtTime: time };
    assert.equal(calc(matching, night).activeExtPrice, 103);
    assert.equal(calc({ ...pre, extended: { prePrice: 108, preTime: '2026-12-04T08:00:00-05:00' } }, night).activeExtLabel, 'NIGHT');
    now = at('2026-12-12T20:30:00-05:00');
    assert.equal(calc(base, night).activeExtLabel, 'POST (CLOSED)');
}

function isolation() {
    now = at('2026-12-06T21:05:00-05:00');
    const cmd = source('src/app/[locale]/app-view/cmd/page.tsx');
    const chart = cmd.match(/<CandleChart\s+ticker=\{data.ticker\}[\s\S]*?price=\{([\s\S]*?)\n\s*\}/)![1];
    const portfolio = source('src/hooks/usePortfolio.ts').match(/const displayPrice = \(pipe.session[\s\S]*?const marketValue = [^;]+;/)![0];
    const dash = source('src/app/[locale]/app-view/dash/page.tsx');
    const sectorPct = dash.match(/const pct = (sess.ext \? sess.pct : stableChangePct\(quote, fb, false\));/)![1];
    const dashFns = ['hasUsableQuote', 'stableChangePct', 'sessionQuote'].map(name =>
        dash.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}'))![0]).join('\n');
    assert.match(cmd, /activeExtPrice, activeExtType, activeExtCarry, activeExtPct \} = regular/);
    for (const quote of [undefined, night]) {
        const regular = calc(base);
        const badge = calc(base, quote);
        const ctx = { ...regular, badge, effectiveSession: 'CLOSED' };
        assert.equal(badge.displayPrice, 100);
        assert.equal(vm.runInNewContext(chart, ctx), 101);
        assert.equal(vm.runInNewContext(portfolio + ' marketValue', { pipe: { session: 'CLOSED', price: 100, extPrice: 101 }, holding: { quantity: 10 }, badge }), 1010);
        const row = { price: 100, previousClose: 80, changePercent: 25, session: 'closed' };
        assert.equal(vm.runInNewContext(transpile(dashFns) + '\nconst sess = sessionQuote(quote); ' + sectorPct, { ...display, quote: row, fb: 0, badge }), 25);
        assert.equal(liveDisplay(row, undefined, { wsConnected: false })?.price, 100);
    }
    for (const path of ['src/hooks/usePortfolio.ts', 'src/app/[locale]/app-view/dash/page.tsx', 'src/app/[locale]/app-view/watchlist/page.tsx']) {
        assert.doesNotMatch(source(path), /useNightQuote|\/api\/live\/night/);
    }
}

function mock(path: string, exports: unknown) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

function nightPercentage() {
    now = at('2026-12-06T21:05:00-05:00');
    for (const close of [null, 0, Infinity, -2]) {
        for (const livePrice of [null, 100]) {
            const result = calc({ ...base, nightClose: close == null ? null : { price: close, date: base.nightClose.date }, regularCloseToday: close, livePrice }, night);
            assert.equal(result.activeExtLabel, 'NIGHT');
            assert.equal(result.activeExtPctKnown, false, 'uncertain CLOSED close');
        }
    }
    assert.equal(calc({ ...base, regularCloseToday: 102 }, night).activeExtPctKnown, true);
    assert.equal(calc({ ...base, session: 'REG' }, night).activeExtPctKnown, false);
    now = at('2026-12-07T04:01:00-05:00');
    for (const close of [null, 0, Infinity, -2]) {
        assert.equal(calc({ ...base, session: 'PRE', nightClose: close == null ? null : { price: close, date: base.nightClose.date }, prevRegularClose: close }, night).activeExtPctKnown, false);
    }
    assert.equal(calc({ ...base, session: 'PRE', prevRegularClose: 100 }, night).activeExtPct, 2);
}

function preHandoff() {
    now = at('2026-12-07T04:01:00-05:00');
    const input = { ...base, session: 'PRE', liveExtPrice: 101, liveExtLabel: 'POST',
        extended: { prePrice: 103, preTime: '2026-12-07T04:00:00-05:00' } };
    const expected = baseline(input);
    assert.deepEqual([expected.activeExtLabel, expected.activeExtPrice], ['POST', 101]);
    for (const quote of [night, undefined]) assert.equal(JSON.stringify(calc(input, quote)), JSON.stringify(expected));
}

function staleClose() {
    now = at('2026-12-07T21:01:00-05:00');
    const q = { price: 102, time: '2026-12-07T21:00:00-05:00' };
    for (const date of ['2026-12-04', undefined, '2026-12-07']) {
        const b = calc({ ...base, regularCloseToday: 80, nightClose: date ? { price: 80, date } : null }, q);
        assert.equal(b.activeExtPrice, 102);
        assert.equal(b.activeExtPctKnown, date === '2026-12-07', 'Monday close date ' + date + ', pct ' + b.activeExtPct);
    }
    now = at('2026-12-08T04:01:00-05:00');
    assert.equal(calc({ ...base, session: 'PRE', nightClose: null }, q).activeExtPctKnown, false);
    assert.equal(calc({ ...base, session: 'PRE', nightClose: { price: 80, date: '2026-12-07' } }, q).activeExtPctKnown, true);
}

// Exercise the actual ticker assembly, merge and cmd badge selection.
const cmdSource = source('src/app/[locale]/app-view/cmd/page.tsx');
function cmdBadge(t: any, polled: any, wsPrice: any, seen = { current: new Map() }) {
    const code = cmdSource.slice(cmdSource.indexOf('  const priceInput ='), cmdSource.indexOf('  const [flash,'));
    return vm.runInNewContext(transpile(code + '\nbadge;'), {
        t, data: { ticker: 'A' }, ticker: 'A', loading: false, effectiveSession: t.session,
        livePrice: polled && { ...polled, extendedTime: null, source: 'ws' }, wsPrice,
        useSWRConfig: () => ({ cache: { get: () => ({ data: { data: { A: polled } } }) } }),
        useRef: () => seen, useEffect: (fn: () => void) => fn(),
        useNightQuote: (symbols: string[]) => symbols.length ? { A: night } : {}, Date,
        calcPriceDisplay: calc, ...require('../src/lib/nightQuote'),
    });
}
function pairedTicker() {
    const route = source('src/app/api/live/ticker/route.ts');
    const merge = route.match(/function mergeFreshOverStale\([\s\S]*?\n\}/)![0];
    const pair = route.slice(route.indexOf('    const nightClosePrice'), route.indexOf(' : null;', route.indexOf('    const nightClose =')) + 8);
    for (const session of ['CLOSED', 'PRE']) {
        now = at(session === 'PRE' ? '2026-12-07T04:01:00-05:00' : '2026-12-06T21:05:00-05:00');
        const observe = (price: number, date: string | null) => ({
            session, prevClose: price, prices: { regularCloseToday: price, regularDate: date, prevRegularClose: price },
            baseline: { value: price, dateET: date },
            nightClose: vm.runInNewContext(transpile(pair + '\nnightClose;'), {
                session, prevRegularClose: price, regularCloseToday: price, nightPrevCloseDate: date,
                regularCloseHoliday: null, S: { day: { c: price }, _intrinio: { nightRegularDate: date } }, OC: {},
            }),
        });
        const old = observe(100, '2026-12-04');
        assert.equal(cmdBadge(old, null, null).activeExtPct, 2);
        const merged = vm.runInNewContext(transpile(merge + '\nmergeFreshOverStale(old, fresh)'), {
            old, fresh: observe(80, null), cashSessionPhaseAt: () => 'closed',
        });
        const badge = cmdBadge(merged, null, null);
        assert.equal(merged.nightClose, null);
        assert.deepEqual([badge.activeExtPrice, badge.activeExtPctKnown], [102, false]);
    }
}
function closedPreLabel() {
    now = at('2026-12-07T04:01:00-05:00');
    const t = { session: 'CLOSED', prices: { regularCloseToday: 100 } };
    const polled = { extendedPrice: 103, extendedTime: '2026-12-07T04:00:00-05:00', extendedLabel: 'PRE' };
    const seen = { current: new Map() };
    const first = cmdBadge(t, polled, { price: 103 }, seen);
    assert.deepEqual([first.activeExtLabel, first.activeExtPrice], ['PRE (CLOSED)', 103]);
    assert.notEqual(cmdBadge(t, null, null, seen).activeExtLabel, 'NIGHT');
    assert.notEqual(cmdBadge(t, null, { price: 103, priceTime: at(polled.extendedTime) }).activeExtLabel, 'NIGHT');
    assert.equal(cmdBadge(t, null, { price: 103, receivedAt: now }).activeExtLabel, 'NIGHT');
}

// Execute the production Redis routing code with an in-memory HTTP transport.
// The VM has no process environment, external fetch or Upstash client.
function proxyClient(values: (keys: string[]) => unknown[], put: (k: string, v: unknown, ttl: number) => boolean, cas: (key: string, expected: any, next: any, ttl: number) => boolean) {
    const proxySource = source('scripts/ec2-redis-proxy.js');
    const lua = (file: string) => file.match(/const NIGHT_CAS_LUA = `([\s\S]*?)`;/)![1];
    assert.equal(lua(proxySource), lua(source('src/services/redisClient.ts')));
    const block = proxySource.slice(proxySource.indexOf('        if (path_ === "/night-cas"'), proxySource.indexOf('        // POST /set-if-newer'));
    const nightCas = vm.runInNewContext('(async function(req, res) {' + block + '})', {
        path_: '/night-cas', readBody: (req: any) => req.body, coalescer: null, NIGHT_CAS_LUA: lua(proxySource),
        redis: { eval: (_: string, count: number, key: string, before: string, after: string, ttl: number) => {
            assert.equal(count, 1);
            return Number(cas(key, before ? JSON.parse(before) : null, after ? JSON.parse(after) : null, ttl));
        } },
    });
    let beforeClaim: (() => Promise<void>) | undefined;
    const exports: any = {};
    const writes: string[] = [];
    const reads: string[] = [];
    let failedPrefix: string | undefined;
    vm.runInNewContext(transpile(source('src/services/redisClient.ts')), {
        exports, Date, AbortController, setTimeout, clearTimeout, Buffer,
        process: { env: { EC2_REDIS_PROXY_URL: 'http://cache.invalid' } },
        require: (name: string) => name === '@upstash/redis' ? {} : require(name),
        console: { warn() {}, log() {}, error() {} },
        fetch: async (address: string, init: RequestInit) => {
            const url = new URL(address);
            assert.equal(url.origin, 'http://cache.invalid');
            if (url.pathname === '/mget') {
                const keys = url.searchParams.get('keys')!.split(',');
                reads.push(...keys);
                return Response.json({ results: values(keys) });
            }
            if (url.pathname === '/night-cas') {
                const { key, expected } = JSON.parse(String(init.body));
                reads.push(key); writes.push(key);
                if (beforeClaim && key.endsWith(':lock:owner') && expected === null) {
                    const wait = beforeClaim;
                    beforeClaim = undefined;
                    await wait();
                }
                let status = 0;
                let body = '';
                await nightCas(init, { writeHead: (n: number) => { status = n; }, end: (s: string) => { body = s; } });
                return new Response(body, { status });
            }
            assert.equal(url.pathname, '/set');
            const { key, value, ttl } = JSON.parse(String(init.body));
            if (failedPrefix && key.startsWith(failedPrefix)) return new Response(null, { status: 503 });
            writes.push(key);
            return Response.json({ ok: put(key, value, ttl) });
        },
    });
    return { client: exports, reads, writes, pauseFirstClaim: (wait: () => Promise<void>) => { beforeClaim = wait; }, failWrites: (prefix: string) => { failedPrefix = prefix; } };
}

function server(jitter = 1) {
    const store = new Map<string, { value: any; expires: number }>();
    const calls: string[] = [];
    const failed = new Set<string>();
    let up = true;
    let storage = true;
    let raw = night;
    let waitForVendor: Promise<void> | undefined;
    mock('../src/services/intrinioClient', {
        getNightLastTrade: async (s: string) => { const observed = raw; calls.push(s); await waitForVendor; if (failed.has(s)) throw Error('vendor offline'); return observed; },
        nightPreSnapshotKey: (s: string) => 'snapshot:' + s,
    });
    const values = (keys: string[]) => keys.map(k => {
        const e = store.get(k);
        return e && e.expires > now ? e.value : null;
    });
    const put = (k: string, value: any, ttl: number) => {
        store.set(k, { value, expires: now + ttl * 1000 * jitter });
        return true;
    };
    // The original route uses this interface when replaying against fb8da27f7.
    const redis = {
        mget: async (...keys: string[]) => values(keys),
        set: async (k: string, value: any, opts: { nx?: boolean; ex: number }) => {
            if (opts.nx && values([k])[0] !== null) return null;
            put(k, value, opts.ex);
            // SET NX EX uses the exact Redis lease, independent of cache wrapper jitter.
            if (opts.nx) store.get(k)!.expires = now + opts.ex * 1000;
            return 'OK';
        },
        multi: () => {
            let counter: string;
            let expiry: number;
            const tx = {
                incr: (k: string) => { counter = k; return tx; },
                expire: (k: string, ttl: number) => { assert.equal(k, counter); expiry = ttl; return tx; },
                exec: async () => {
                    const count = (values([counter])[0] ?? 0) + 1;
                    put(counter, count, expiry);
                    return [count, 1];
                },
            };
            return tx;
        },
    };
    const cas = (key: string, expected: unknown, next: unknown, ttl: number) => {
        if (!storage) throw Error('offline');
        if (JSON.stringify(expected) !== JSON.stringify(values([key])[0])) return false;
        if (next === null) store.delete(key);
        else store.set(key, { value: next, expires: now + ttl * 1000 });
        return true;
    };
    let proxy: ReturnType<typeof proxyClient> | undefined;
    mock('../src/services/redisClient', {
        getUpstashClient: () => up ? redis : null,
        compareNightCache: async (k: string, expected: unknown, next: unknown, ttl: number) => {
            if (!storage) throw Error('offline');
            return proxy ? proxy.client.compareNightCache(k, expected, next, ttl) : cas(k, expected, next, ttl);
        },
        mgetFromCacheStrict: async (keys: string[]) => {
            if (!storage) throw Error('offline');
            return proxy ? proxy.client.mgetFromCacheStrict(keys) : values(keys);
        },
        setInCache: async (k: string, v: any, ttl: number) => storage && (proxy ? proxy.client.setInCache(k, v, ttl) : put(k, v, ttl)),
    });
    const instance = () => {
        const path = '../src/app/api/live/night/route';
        const admission = '../src/app/api/live/night/admission';
        if (fs.existsSync(require.resolve(path).replace(/route\.ts$/, 'admission.ts'))) delete require.cache[require.resolve(admission)];
        delete require.cache[require.resolve(path)];
        const { GET } = require(path);
        return (s: string) => GET(new Request('http://local/api/live/night?symbols=' + s));
    };
    const request = instance();
    const read = async (s: string) => {
        const res = await request(s);
        assert.equal(res.status, 200);
        return res.json();
    };
    return {
        store, calls, instance, read, failed,
        proxyOnly: () => { up = false; proxy = proxyClient(values, put, cas); return proxy; },
        offline: () => { up = storage = false; },
        setRaw: (q: typeof night) => { raw = q; },
        pauseVendor: (until: Promise<void>) => { waitForVendor = until; },
    };
}

async function endpoint() {
    const { store, calls, read, setRaw } = server();
    const names = Array.from({ length: 30 }, (_, i) => 'S' + i);
    now = at('2026-12-06T20:59:00-05:00');
    assert.deepEqual(await read('A'), {}); assert.equal(calls.length, 0);
    now = at('2026-12-06T21:05:00-05:00');
    assert.deepEqual(Object.keys(await read(names.join(','))), names.slice(0, 20));
    assert.deepEqual([...calls].sort(), names.slice(0, 20).sort()); calls.length = 0;
    now += 59_999; await read(names.join(',')); assert.equal(calls.length, 0);
    now++; await Promise.all([read('S0'), read('S0')]); assert.deepEqual(calls, ['S0']);
    setRaw({ ...night, time: '2026-12-04T16:30:00-05:00' }); assert.deepEqual(await read('BAD'), { BAD: { status: 'none' } });
    calls.length = 0; await read('BAD'); assert.equal(calls.length, 0);
    now = at('2026-12-07T04:01:00-05:00');
    setRaw({ ...night, price: 0 });
    assert.deepEqual(await read('INVALID'), { INVALID: { status: 'unknown' } });
    calls.length = 0;
    setRaw(night);
    store.set('snapshot:A', { value: { rt: { last_price: 103, last_time: '2026-12-07T04:00:00-05:00' } }, expires: now + 10_000 });
    assert.deepEqual(await read('A,B'), { A: { pre: true }, B: night }); assert.deepEqual(calls, ['B']);
    setRaw({ price: 103, time: '2026-12-07T04:00:01-05:00' });
    assert.deepEqual(await read('C'), { C: { pre: true } });
    now += 61_000; calls.length = 0; assert.deepEqual(await read('A,C'), { A: { pre: true }, C: { pre: true } }); assert.equal(calls.length, 0);
    now = at('2026-12-07T09:31:00-05:00');
    assert.deepEqual(await read(names.join(',')), {}); assert.equal(calls.length, 0);
}

async function concurrentPre() {
    now = at('2026-12-07T04:00:01-05:00');
    const { calls, read, store, pauseVendor } = server();
    let resume!: () => void;
    pauseVendor(new Promise<void>(resolve => { resume = resolve; }));
    const pending = read('A');
    await new Promise(r => setImmediate(r));
    assert.deepEqual(calls, ['A']);
    store.set('snapshot:A', { value: { rt: { last_price: 103, last_time: new Date(now).toISOString() } }, expires: now + 1000 });
    const firstPre = await read('A');
    resume();
    const slow = await pending;
    assert.deepEqual(firstPre, { A: { pre: true } });
    assert.deepEqual(slow, firstPre, 'slow NIGHT fetch after a concurrent PRE stop');
    store.set('app:night:v1:2026-12-07:B:pre', { value: true, expires: now + 1000 });
    assert.deepEqual(await read('B'), { B: { pre: true } });
    now += 10_000;
    assert.deepEqual(await read('A,B'), { A: { pre: true }, B: { pre: true } });
    assert.deepEqual(calls, ['A']);
}

async function concurrentPreFailure() {
    now = at('2026-12-07T04:01:00-05:00');
    const { instance, store, pauseVendor, failed, calls } = server();
    const original = instance(), other = instance();
    let resume!: () => void;
    pauseVendor(new Promise<void>(resolve => { resume = resolve; }));
    const batch = original('A,B');
    await new Promise(r => setImmediate(r));
    assert.deepEqual(calls.sort(), ['A', 'B']);
    store.set('snapshot:A', { value: { rt: { last_price: 103, last_time: new Date(now).toISOString() } }, expires: now + 1000 });
    assert.deepEqual(await (await other('A')).json(), { A: { pre: true } });
    failed.add('A'); resume();
    const res = await batch;
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { A: { pre: true }, B: night });
}

async function olderNight() {
    now = at('2026-12-06T22:10:00-05:00');
    const { instance, setRaw } = server();
    const latest = { price: 105, time: '2026-12-06T22:09:59-05:00' };
    for (const [q, delay] of [[latest, 0], [{ price: 102, time: '2026-12-06T21:05:00-05:00' }, 61_000],
        [{ price: 101, time: '2026-12-04T16:30:00-05:00' }, 61_000], [night, 3 * 3600_000]] as const) {
        now += delay;
        setRaw(q);
        assert.deepEqual(await (await instance()('A')).json(), { A: latest });
    }
}

async function delayedNightOwner() {
    now = at('2026-12-06T22:10:00-05:00');
    const { instance, setRaw, pauseVendor } = server();
    let resume!: () => void;
    pauseVendor(new Promise<void>(resolve => { resume = resolve; }));
    const slow = instance()('A');
    await new Promise(r => setImmediate(r));
    now += 5001;
    const newest = { price: 105, time: '2026-12-06T22:09:59-05:00' };
    setRaw(newest); pauseVendor(Promise.resolve());
    assert.deepEqual(await (await instance()('A')).json(), { A: newest });
    resume();
    assert.deepEqual(await (await slow).json(), { A: newest });
    assert.deepEqual(await (await instance()('A')).json(), { A: newest });
}

async function lockOwnership() {
    now = at('2026-12-06T22:10:00-05:00');
    const { instance, store, proxyOnly } = server();
    const proxy = proxyOnly();
    const key = 'app:night:v2:2026-12-07:A';
    const module = '../src/app/api/live/night/admission';
    instance(); const a = require(module).admit;
    instance(); const b = require(module).admit;
    let resume!: () => void;
    proxy.pauseFirstClaim(() => new Promise<void>(resolve => { resume = resolve; }));
    const first = a(key, now + 60_000);
    await new Promise(r => setImmediate(r));
    const owner = await b(key, now + 60_000);
    resume();
    assert.equal(await first, 'busy');
    assert.equal(typeof owner.release, 'function');
    assert.equal(store.get(key + ':lock:owner')!.expires, now + 5000);
    assert.equal(await b(key, now + 60_000), 'busy');
    now += 5000; // Owner failed to release. A new owner acquires the expired lease.
    const successor = await b(key, now + 60_000);
    assert.equal(typeof successor.release, 'function');
    await owner.release();
    assert.equal(await a(key, now + 60_000), 'busy', 'late release cannot unlock successor');
    await successor.release();
    const third = await a(key, now + 60_000);
    assert.equal(typeof third.release, 'function');
    await third.release();
}

async function distributed() {
    now = at('2026-12-06T21:05:00-05:00');
    const { calls, instance } = server();
    const a = instance(), b = instance();
    const responses = await Promise.all([a('SAME'), b('SAME')]);
    for (const response of responses) assert.deepEqual(await response.json(), { SAME: night });
    assert.deepEqual(calls, ['SAME'], 'two independent route instances');
}

async function proxyAndFallback() {
    now = at('2026-12-06T21:05:59-05:00');
    const { read, calls, proxyOnly, offline } = server();
    const proxy = proxyOnly();
    for (let i = 0; i < 3; i++) {
        assert.deepEqual(await read('EC'), { EC: night });
        now += 60_000;
    }
    assert.equal(calls.length, 3);
    for (const prefix of [':lock:', 'app:night:budget:']) {
        assert.ok(proxy.reads.some(k => k.includes(prefix)) && proxy.writes.some(k => k.includes(prefix)));
    }
    proxy.failWrites('app:night:budget:');
    assert.deepEqual(await read('BUDGETDOWN'), { BUDGETDOWN: night });
    offline();
    await Promise.all([read('A'), read('A')]);
    assert.equal(calls.filter(s => s === 'A').length, 1);
    const group = (i: number) => Array.from({ length: 20 }, (_, n) => 'F' + (20 * i + n)).join(',');
    await read(group(0));
    now += 1000;
    await read(group(1));
    assert.equal(calls.length - 3, 30, 'fallback cap across minute boundary');
    now += 60_000;
    assert.deepEqual(await read('BACK'), { BACK: night });
}

async function contention() {
    now = at('2026-12-06T21:05:00-05:00');
    const { instance, pauseVendor, calls } = server();
    let resume!: () => void;
    pauseVendor(new Promise<void>(resolve => { resume = resolve; }));
    const a = instance(), b = instance();
    const first = a('WAIT');
    await new Promise(r => setImmediate(r));
    const start = performance.now();
    const late = await b('WAIT');
    const elapsed = performance.now() - start;
    const body = await late.json();
    resume();
    await first;
    assert.equal(late.status, 200);
    assert.deepEqual(body, { WAIT: { status: 'unknown' } });
    assert.ok(elapsed >= 1400 && elapsed < 1700, 'lock contention wait ' + elapsed);
    assert.deepEqual(calls, ['WAIT']);
    assert.deepEqual(await (await b('WAIT')).json(), { WAIT: night });
}

async function budget() {
    now = at('2026-12-06T21:05:59-05:00');
    const { calls, instance } = server();
    const a = instance(), b = instance();
    const burst = (prefix: string) => Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b)(
        Array.from({ length: 20 }, (_, j) => prefix + (20 * i + j)).join(',')
    )));
    await burst('S');
    const first = calls.length;
    now += 1000;
    await burst('T');
    assert.equal(calls.length, 120, 'two adjacent minute bursts, calls ' + first + ' + ' + (calls.length - first));
    assert.equal(first, 60);
}

async function partial() {
    now = at('2026-12-07T04:01:00-05:00');
    const { store, instance, failed } = server();
    store.set('snapshot:A', { value: { rt: { last_price: 103, last_time: new Date(now).toISOString() } }, expires: now + 1000 });
    failed.add('B'); failed.add('C');
    const request = instance();
    const res = await request('A,B');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { A: { pre: true }, B: { status: 'unknown' } });
    const all = await request('C');
    assert.equal(all.status, 503);
    assert.deepEqual(await all.json(), { C: { status: 'unknown' } });
}

async function freshness() {
    for (const jitter of [0.9, 1.1]) {
        now = at('2026-12-06T21:05:00-05:00');
        const { calls, read, setRaw, store } = server(jitter);
        await read('A');
        now += 55_000;
        await read('A');
        assert.equal(calls.length, 1, '55s after fetch');
        assert.ok([...store.values()].some(e => e.value?.fetchedAt === now - 55_000));
        now += 5_000;
        setRaw({ price: 105, time: new Date(now).toISOString() });
        assert.equal((await read('A')).A.price, 105, '60s after fetch');
    }
}

async function preExpiry() {
    for (const jitter of [0.9, 1.1]) {
        now = at('2026-12-07T04:00:00-05:00');
        const { calls, read, setRaw, store, instance } = server(jitter);
        setRaw({ price: 103, time: new Date(now).toISOString() });
        await read('A');
        const w = nightWindow(now)!;
        const stop = [...store.values()].find(e => e.value?.date === w.date && e.value?.end === w.end);
        setRaw(night);
        now = w.end - 1;
        assert.deepEqual(await read('A'), { A: { pre: true } });
        assert.equal(calls.length, 1);
        assert.ok(stop);
        stop.value = { ...stop.value, end: w.end - 1 };
        assert.deepEqual(await (await instance()('A')).json(), { A: night }, 'ignore a marker with another end');
        stop.value = { date: '2026-12-04', end: w.end };
        assert.deepEqual(await (await instance()('A')).json(), { A: night }, 'ignore a marker for another night');
    }
}

async function clientPolling() {
    let cleanup = () => {};
    let visible = true;
    let active = true;
    let requests = 0;
    let latest: any = {};
    let timer: (() => void) | undefined;
    const listeners = new Map<string, () => void>();
    const exports: any = {};
    const doc = {
        addEventListener: (k: string, fn: () => void) => listeners.set(k, fn),
        removeEventListener: (k: string) => listeners.delete(k),
    };
    const deps: Record<string, any> = {
        react: {
            useEffect: (fn: any) => { cleanup = fn(); },
            useState: () => [latest, (update: any) => { latest = typeof update === 'function' ? update(latest) : update; }],
        },
        '@/lib/native/appActivity': { isAppInForeground: () => visible && active },
        '@/lib/nightQuote': require('../src/lib/nightQuote'),
    };
    const newest = { price: 105, time: '2026-12-06T22:09:59-05:00' };
    const responses = [
        { A: night, B: night }, null, null, { A: newest }, { A: { price: 102, time: '2026-12-06T21:05:00-05:00' } },
        { A: { status: 'none' } }, { A: { status: 'unknown' }, B: { pre: true } }, { A: night, B: night },
    ];
    vm.runInNewContext(transpile(source('src/hooks/useNightQuote.ts')), {
        exports, require: (name: string) => deps[name], Date, AbortController, document: doc,
        setTimeout: (f: () => void) => { timer = f; return 1; },
        clearTimeout: () => { timer = undefined; },
        fetch: async () => {
            requests++;
            if (requests === 3 || requests > responses.length) throw Error('offline');
            const body = responses[requests - 1];
            return { ok: body !== null, json: async () => body };
        },
    });
    now = at('2026-12-06T20:59:00-05:00');
    exports.useNightQuote(['A', 'B']); assert.equal(requests, 0);
    now += 60_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(requests, 1); assert.equal(latest.A.price, 102);
    listeners.get('app:resume')!(); assert.equal(requests, 1);
    now += 60_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(requests, 2); assert.equal(latest.A.price, 102);
    active = false; listeners.get('app:pause')!(); assert.equal(timer, undefined);
    now += 60_000; visible = false; active = true; listeners.get('app:resume')!(); assert.equal(requests, 2);
    visible = true; listeners.get('visibilitychange')!(); assert.equal(requests, 3);
    await new Promise(r => setImmediate(r)); assert.equal(latest.A.price, 102);
    now = at('2026-12-06T22:10:00-05:00');
    for (let i = 0; i < 3; i++) {
        timer!(); await new Promise(r => setImmediate(r));
        assert.equal(latest.A.price, 105, 'new, older, then no night trade');
        now += 61_000;
    }
    now = at('2026-12-07T04:00:00-05:00'); timer!(); await new Promise(r => setImmediate(r));
    assert.deepEqual(Object.keys(latest), ['A'], 'unknown A and PRE B');
    now += 60_000; timer!(); await new Promise(r => setImmediate(r)); assert.equal(latest.A.price, 105);
    assert.equal(latest.B, undefined, 'confirmed PRE ends this night');
    // A suspended timer can resume inside the next night's window while offline.
    now += 24 * 3600_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(Object.keys(latest).length, 0, 'network error after a night change');
    now = at('2026-12-08T09:30:00-05:00'); timer!(); assert.equal(requests, 9);
    assert.equal(Object.keys(latest).length, 0);
    cleanup(); assert.equal(listeners.size, 0);
}

async function main() {
    compareBaseline(); boundaries(); isolation();
    let failures = 0;
    for (const check of [pairedTicker, closedPreLabel, concurrentPreFailure, olderNight, delayedNightOwner, lockOwnership, proxyAndFallback, preHandoff, staleClose, contention, budget, partial, nightPercentage, endpoint, distributed, freshness, preExpiry, clientPolling, concurrentPre]) {
        try { await check(); console.log(check.name, 'passed'); }
        catch (e) { console.error(check.name, (e as Error).message); failures++; }
    }
    assert.equal(failures, 0);
    console.log('night window, handoff, five consumers, route cache and call budget passed');
}
const watchdog = setTimeout(() => { throw Error('night suite did not finish'); }, 30_000);
void main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => clearTimeout(watchdog));
