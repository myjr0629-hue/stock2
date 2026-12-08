// Offline only. ts-node --transpile-only -r tsconfig-paths/register (CommonJS, node resolution).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import * as display from '../src/utils/calcPriceDisplay';
import { nightWindow, isNightPrint } from '../src/lib/nightQuote';
import { liveDisplay } from '../src/utils/liveQuote';

const base = { session: 'CLOSED', livePrice: 100, regularCloseToday: 100, prevRegularClose: 80, extended: { postPrice: 101 } };
const night = { price: 102, time: '2026-12-06T21:00:00-05:00' };
const at = (s: string) => Date.parse(s);
let now = at('2026-12-06T21:05:00-05:00');
Date.now = () => now;
const calc = display.calcPriceDisplay;
const source = (path: string) => fs.readFileSync(path, 'utf8');
const transpile = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;

function compareBaseline() {
    const old = execFileSync('git', ['show', '682304044:src/utils/calcPriceDisplay.ts'], { encoding: 'utf8' });
    const exports: any = {};
    vm.runInNewContext(transpile(old), { exports });
    let count = 0;
    for (const session of ['CLOSED', 'PRE', 'POST', 'REG', 'RTH', 'MARKET', 'PRE_CLOSE', '']) {
        for (const liveExtLabel of ['', 'PRE', 'POST', 'POST (CLOSED)', 'PRE CLOSE', 'NIGHT']) {
            for (const price of [null, 0, 100, 102]) {
                for (const extended of [null, { prePrice: 85 }, { postPrice: 101 }, { prevPostPrice: 93 }]) {
                    const row = { ...base, session, liveExtLabel, liveExtPrice: price, extended };
                    assert.equal(JSON.stringify(calc(row)), JSON.stringify(exports.calcPriceDisplay(row)));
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
    for (const input of [{ ...pre, liveExtPrice: 103, liveExtLabel: 'PRE', liveExtTime: time },
        { ...pre, liveExtPrice: 101, liveExtLabel: 'POST', extended: { prePrice: 103, preTime: time } }]) {
        const b = calc(input, night);
        assert.deepEqual([b.activeExtLabel, b.activeExtPrice, b.activeExtPct], ['PRE', 103, 3]);
    }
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
            const result = calc({ ...base, regularCloseToday: close, livePrice }, night);
            assert.equal(result.activeExtLabel, 'NIGHT');
            assert.equal(result.activeExtPctKnown, false, 'uncertain CLOSED close');
        }
    }
    assert.equal(calc({ ...base, regularCloseToday: 102 }, night).activeExtPctKnown, true);
    assert.equal(calc({ ...base, session: 'REG' }, night).activeExtPctKnown, false);
    now = at('2026-12-07T04:01:00-05:00');
    for (const close of [null, 0, Infinity, -2]) {
        assert.equal(calc({ ...base, session: 'PRE', prevRegularClose: close }, night).activeExtPctKnown, false);
    }
    assert.equal(calc({ ...base, session: 'PRE', prevRegularClose: 100 }, night).activeExtPct, 2);
}

function server(jitter = 1) {
    const store = new Map<string, { value: any; expires: number }>();
    let calls: string[] = [];
    let raw = night;
    let waitForVendor: Promise<void> | undefined;
    mock('../src/services/intrinioClient', {
        getNightLastTrade: async (s: string) => { calls.push(s); await waitForVendor; return raw; },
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
    mock('../src/services/redisClient', {
        getUpstashClient: () => redis,
        mgetFromCacheStrict: async (keys: string[]) => values(keys),
        setInCache: async (k: string, v: any, ttl: number) => put(k, v, ttl),
    });
    const instance = () => {
        const path = '../src/app/api/live/night/route';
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
        store, calls, redis, instance, read,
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
    assert.deepEqual(calls, names.slice(0, 20)); calls.length = 0;
    now += 59_999; await read(names.join(',')); assert.equal(calls.length, 0);
    now++; await Promise.all([read('S0'), read('S0')]); assert.deepEqual(calls, ['S0']);
    setRaw({ ...night, price: 0 }); assert.deepEqual(await read('BAD'), {});
    calls.length = 0; await read('BAD'); assert.equal(calls.length, 0);
    now = at('2026-12-07T04:01:00-05:00');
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

async function distributed() {
    now = at('2026-12-06T21:05:00-05:00');
    const { calls, instance } = server();
    const a = instance(), b = instance();
    await Promise.all([a('SAME'), b('SAME')]);
    assert.deepEqual(calls, ['SAME'], 'two independent route instances');
}

async function budget() {
    now = at('2026-12-06T21:05:00-05:00');
    const { calls, instance, redis } = server();
    const a = instance(), b = instance();
    await Promise.all(Array.from({ length: 7 }, (_, i) => (i % 2 ? a : b)(
        Array.from({ length: 20 }, (_, j) => 'S' + (20 * i + j)).join(',')
    )));
    assert.equal(calls.length, 120, 'one global minute');
    now += 60_000;
    await b('NEXT');
    assert.equal(calls.length, 121);
    redis.multi = () => { throw Error('offline'); };
    assert.equal((await a('OFFLINE')).status, 503);
    assert.equal(calls.length, 121);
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
        setRaw({ ...night, price: 105 });
        assert.equal((await read('A')).A.price, 105, '60s after fetch');
    }
}

async function preExpiry() {
    for (const jitter of [0.9, 1.1]) {
        now = at('2026-12-07T04:00:00-05:00');
        const { calls, read, setRaw, store } = server(jitter);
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
        assert.deepEqual(await read('A'), { A: night }, 'ignore a marker with another end');
        stop.value = { date: '2026-12-04', end: w.end };
        assert.deepEqual(await read('A'), { A: night }, 'ignore a marker for another night');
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
    vm.runInNewContext(transpile(source('src/hooks/useNightQuote.ts')), {
        exports, require: (name: string) => deps[name], Date, AbortController, document: doc,
        setTimeout: (f: () => void) => { timer = f; return 1; },
        clearTimeout: () => { timer = undefined; },
        fetch: async () => {
            requests++;
            if (requests === 3 || requests >= 6) throw Error('offline');
            return { ok: requests !== 2, json: async () => requests === 4 ? { B: { pre: true } } : { A: night, B: night } };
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
    now = at('2026-12-07T04:00:00-05:00'); timer!(); await new Promise(r => setImmediate(r));
    assert.equal(Object.keys(latest).length, 0, '200 with omitted A and PRE B');
    now += 60_000; timer!(); await new Promise(r => setImmediate(r)); assert.equal(latest.A.price, 102);
    // A suspended timer can resume inside the next night's window while offline.
    now += 24 * 3600_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(Object.keys(latest).length, 0, 'network error after a night change');
    now = at('2026-12-08T09:30:00-05:00'); timer!(); assert.equal(requests, 6);
    assert.equal(Object.keys(latest).length, 0);
    cleanup(); assert.equal(listeners.size, 0);
}

async function main() {
    compareBaseline(); boundaries(); isolation();
    let failures = 0;
    for (const check of [nightPercentage, endpoint, distributed, budget, freshness, preExpiry, clientPolling, concurrentPre]) {
        try { await check(); console.log(check.name, 'passed'); }
        catch (e) { console.error(check.name, (e as Error).message); failures++; }
    }
    assert.equal(failures, 0);
    console.log('night window, handoff, five consumers, route cache and call budget passed');
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
