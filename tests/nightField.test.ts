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

async function endpoint() {
    const store = new Map<string, { value: any; expires: number }>();
    let calls: string[] = [];
    let raw = night;
    mock('../src/services/intrinioClient', {
        getNightLastTrade: async (s: string) => { calls.push(s); return raw; },
        nightPreSnapshotKey: (s: string) => 'snapshot:' + s,
    });
    mock('../src/services/redisClient', {
        mgetFromCacheStrict: async (keys: string[]) => keys.map(k => { const e = store.get(k); return e && e.expires > now ? e.value : null; }),
        setInCache: async (k: string, value: any, ttl: number) => { store.set(k, { value, expires: now + ttl * 1000 }); return true; },
    });
    const { GET } = await import('../src/app/api/live/night/route');
    const read = async (s: string) => (await GET(new Request('http://local/api/live/night?symbols=' + s))).json();
    const names = Array.from({ length: 30 }, (_, i) => 'S' + i);
    now = at('2026-12-06T20:59:00-05:00');
    assert.deepEqual(await read('A'), {}); assert.equal(calls.length, 0);
    now = at('2026-12-06T21:05:00-05:00');
    assert.deepEqual(Object.keys(await read(names.join(','))), names.slice(0, 20));
    assert.deepEqual(calls, names.slice(0, 20)); calls = [];
    now += 59_999; await read(names.join(',')); assert.equal(calls.length, 0);
    now++; await Promise.all([read('S0'), read('S0')]); assert.deepEqual(calls, ['S0']);
    raw = { ...night, price: 0 }; assert.deepEqual(await read('BAD'), {});
    calls = []; await read('BAD'); assert.equal(calls.length, 0);
    now = at('2026-12-07T04:01:00-05:00');
    raw = night;
    store.set('snapshot:A', { value: { rt: { last_price: 103, last_time: '2026-12-07T04:00:00-05:00' } }, expires: now + 10_000 });
    assert.deepEqual(await read('A,B'), { B: night }); assert.deepEqual(calls, ['B']);
    raw = { price: 103, time: '2026-12-07T04:00:01-05:00' };
    assert.deepEqual(await read('C'), {});
    now += 61_000; calls = []; assert.deepEqual(await read('A,C'), {}); assert.equal(calls.length, 0);
    now = at('2026-12-07T09:31:00-05:00');
    assert.deepEqual(await read(names.join(',')), {}); assert.equal(calls.length, 0);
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
            useState: () => [latest, (update: any) => { latest = update(latest); }],
        },
        '@/lib/native/appActivity': { isAppInForeground: () => visible && active },
        '@/lib/nightQuote': require('../src/lib/nightQuote'),
    };
    vm.runInNewContext(transpile(source('src/hooks/useNightQuote.ts')), {
        exports, require: (name: string) => deps[name], Date, AbortController, document: doc,
        setTimeout: (f: () => void) => { timer = f; return 1; },
        clearTimeout: () => { timer = undefined; },
        fetch: async () => { requests++; return { ok: true, json: async () => requests === 1 ? { A: night } : {} }; },
    });
    now = at('2026-12-06T20:59:00-05:00');
    exports.useNightQuote(['A']); assert.equal(requests, 0);
    now += 60_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(requests, 1); assert.equal(latest.A.price, 102);
    listeners.get('app:resume')!(); assert.equal(requests, 1);
    now += 60_000; timer!(); await new Promise(r => setImmediate(r));
    assert.equal(requests, 2); assert.equal(latest.A.price, 102);
    active = false; listeners.get('app:pause')!(); assert.equal(timer, undefined);
    now += 60_000; visible = false; active = true; listeners.get('app:resume')!(); assert.equal(requests, 2);
    visible = true; listeners.get('visibilitychange')!(); assert.equal(requests, 3);
    now = at('2026-12-07T09:30:00-05:00'); timer!(); assert.equal(requests, 3);
    assert.equal(Object.keys(latest).length, 0);
    cleanup(); assert.equal(listeners.size, 0);
}

async function main() {
    compareBaseline(); boundaries(); isolation(); await endpoint(); await clientPolling();
    console.log('night window, handoff, five consumers, route cache and call budget passed');
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
