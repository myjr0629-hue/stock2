// Offline only. ts-node --transpile-only -r tsconfig-paths/register (CommonJS, node resolution).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import * as display from '../src/utils/calcPriceDisplay';
import { nightWindow, isNightPrint, confirmedPreDate } from '../src/lib/nightQuote';
import { liveDisplay } from '../src/utils/liveQuote';

const base = { session: 'CLOSED', livePrice: 100, regularCloseToday: 100, prevRegularClose: 80, extended: { postPrice: 101 } };
const night = { price: 102, time: '2026-12-06T21:00:00-05:00' };
const at = (s: string) => Date.parse(s);
let now = at('2026-12-06T21:05:00-05:00');
const realNow = Date.now;
Date.now = () => now;
const calc = display.calcPriceDisplay;
const source = (path: string) => fs.readFileSync(path, 'utf8');
const transpile = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;

// 1. Without a NIGHT quote the shared display function is byte-identical to origin/main.
function compareBaseline() {
    const old = execFileSync('git', ['show', 'origin/main:src/utils/calcPriceDisplay.ts'], { encoding: 'utf8' });
    const exports: any = {};
    vm.runInNewContext(transpile(old), { exports });
    const baseline = exports.calcPriceDisplay;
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
    assert.equal(count, 768);
    return baseline;
}

// 2. Window boundaries (ET, DST, weekends, holidays) and what counts as a night print.
function boundaries() {
    for (const [date, active] of [
        ['2026-12-06T20:59:59-05:00', false], ['2026-12-06T21:00:00-05:00', true],
        ['2026-12-07T03:59:00-05:00', true], ['2026-12-07T04:01:00-05:00', true],
        ['2026-12-07T09:29:59-05:00', true], ['2026-12-07T09:30:00-05:00', false],
        ['2026-12-11T21:05:00-05:00', false], ['2026-12-24T21:05:00-05:00', false],
    ] as const) assert.equal(!!nightWindow(at(date)), active, date);
    for (const [date, utc] of [['2026-03-08T21:05:00-04:00', '2026-03-09T01:00:00Z'], ['2026-11-01T21:05:00-05:00', '2026-11-02T02:00:00Z']]) {
        assert.equal(nightWindow(at(date))!.start, at(utc));
    }
    const w = nightWindow(now)!;
    for (const q of [{ ...night, time: '2026-12-06T21:05:01-05:00' }, { ...night, time: '2026-12-05T21:05:00-05:00' },
        { ...night, time: '' }, { ...night, time: '2026-12-07' }, { ...night, price: 0 }]) assert.equal(isNightPrint(q, w, now), false);
}

// 3. Display: label, reference = the same close the existing extended field uses, PRE takes over.
function displayRules(baseline: any) {
    now = at('2026-12-06T21:05:00-05:00');
    const b = calc(base, night);
    assert.deepEqual([b.activeExtLabel, b.activeExtPrice, b.activeExtPctKnown, b.activeExtPct], ['NIGHT', 102, true, 2]);
    assert.equal(b.displayPrice, 100, 'main price untouched');
    assert.equal(calc({ ...base, regularCloseToday: 0 }, night).activeExtPct, 2, 'falls back to the big price shown');
    assert.equal(calc({ ...base, regularCloseToday: 0, livePrice: 0, prevRegularClose: 0 }, night).activeExtPctKnown, false);
    assert.equal(calc({ ...base, session: 'REG' }, night).activeExtLabel, baseline({ ...base, session: 'REG' }).activeExtLabel, 'never during regular hours');
    now = at('2026-12-07T04:01:00-05:00');
    const pre = { ...base, session: 'PRE', prevRegularClose: 100, regularCloseToday: 0 };
    assert.deepEqual([calc(pre, night).activeExtLabel, calc(pre, night).activeExtPct], ['NIGHT', 2], '04:00 hold until first PRE trade');
    const realPre = { ...pre, liveExtPrice: 103, liveExtLabel: 'PRE', liveExtTime: '2026-12-07T04:00:00-05:00' };
    assert.equal(JSON.stringify(calc(realPre, night)), JSON.stringify(baseline(realPre)), 'a real PRE trade wins');
    assert.equal(calc({ ...pre, extended: { prePrice: 108, preTime: '2026-12-04T08:00:00-05:00' } }, night).activeExtLabel, 'NIGHT', 'old PRE is not today');
    now = at('2026-12-12T20:30:00-05:00');
    assert.equal(calc(base, night).activeExtLabel, baseline(base).activeExtLabel, 'Saturday: no night session');
}

// 4. PRE confirmation: only real trades after 04:00 ET; WS fair value is not a trade.
function preConfirmation() {
    now = at('2026-12-07T04:01:00-05:00');
    const input: any = { ...base, session: 'CLOSED' };
    const t = at('2026-12-07T04:00:30-05:00');
    assert.equal(confirmedPreDate(input, null, { price: 103, priceTime: t, priceBasis: 'fair_value' }), undefined);
    assert.equal(confirmedPreDate(input, null, { price: 103, priceTime: t, priceBasis: null }), undefined);
    assert.equal(confirmedPreDate(input, null, { price: 103, priceTime: t, priceBasis: 'trade' }), '2026-12-07');
    assert.equal(confirmedPreDate(input, null, { price: 103, priceTime: at('2026-12-07T03:59:00-05:00'), priceBasis: 'trade' }), undefined);
    assert.equal(confirmedPreDate(input, { extendedPrice: 103, extendedTime: '2026-12-07T04:00:05-05:00' }, null), '2026-12-07');
    assert.equal(confirmedPreDate(input, { extendedPrice: 103, extendedTime: '2026-12-07T03:52:00-05:00' }, null), undefined);
}

// 5. NIGHT never leaks outside the stock-detail extended field.
function isolation() {
    now = at('2026-12-06T21:05:00-05:00');
    const cmd = source('src/app/[locale]/app-view/cmd/page.tsx');
    const chart = cmd.match(/<CandleChart\s+ticker=\{data.ticker\}[\s\S]*?price=\{([\s\S]*?)\n\s*\}/)![1];
    const portfolio = source('src/hooks/usePortfolio.ts').match(/const displayPrice = \(pipe.session[\s\S]*?const marketValue = [^;]+;/)![0];
    assert.match(cmd, /activeExtPrice, activeExtType, activeExtCarry, activeExtPct \} = regular/);
    for (const quote of [undefined, night]) {
        const regular = calc(base);
        const badge = calc(base, quote);
        assert.equal(vm.runInNewContext(chart, { ...regular, badge, effectiveSession: 'CLOSED' }), 101, 'chart keeps POST');
        assert.equal(vm.runInNewContext(portfolio + ' marketValue', { pipe: { session: 'CLOSED', price: 100, extPrice: 101 }, holding: { quantity: 10 }, badge }), 1010);
        assert.equal(liveDisplay({ price: 100, previousClose: 80, changePercent: 25, session: 'closed' }, undefined, { wsConnected: false })?.price, 100);
    }
    for (const path of ['src/hooks/usePortfolio.ts', 'src/app/[locale]/app-view/dash/page.tsx', 'src/app/[locale]/app-view/watchlist/page.tsx']) {
        assert.doesNotMatch(source(path), /useNightQuote|\/api\/live\/night/);
    }
    // No proxy / shared-client change: production EC2 needs no deploy.
    for (const path of ['scripts/ec2-redis-proxy.js', 'src/services/redisClient.ts', 'src/app/api/live/ticker/route.ts']) {
        assert.equal(source(path), execFileSync('git', ['show', 'origin/main:' + path], { encoding: 'utf8' }), path);
    }
}

// 6. Server: store, budget, monotonic, errors — with in-memory store and vendor.
function mock(path: string, exports: unknown) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
const store = new Map<string, unknown>();
let storeDown = false;
let vendorCalls = 0;
let vendor: (s: string) => unknown = () => null;
mock('../src/services/redisClient', {
    mgetFromCacheStrict: async (keys: string[]) => { if (storeDown) throw Error('down'); return keys.map(k => store.has(k) ? store.get(k) : null); },
    setInCache: async (k: string, v: unknown) => { if (storeDown) return false; store.set(k, v); return true; },
});
mock('../src/services/intrinioClient', {
    nightPreSnapshotKey: (s: string) => 'snap:' + s,
    getNightLastTrade: async (s: string) => { vendorCalls++; return vendor(s); },
});
const { readNight, _resetNightRouteForTest, NIGHT_SHARED_PER_MIN, NIGHT_LOCAL_PER_MIN } = require('../src/services/nightRead');
const reset = () => { store.clear(); storeDown = false; vendorCalls = 0; _resetNightRouteForTest(); };

async function server() {
    now = at('2026-12-06T22:10:00-05:00');
    let w = nightWindow(now)!;
    const p = (price: number, time: string) => ({ price, time });

    // Fresh shared cache → no vendor call.
    reset(); vendor = () => p(105, '2026-12-06T22:09:59-05:00');
    assert.deepEqual((await readNight(['A'], w, now)).A, p(105, '2026-12-06T22:09:59-05:00'));
    assert.equal(vendorCalls, 1);
    now += 10_000; await readNight(['A'], w, now);
    assert.equal(vendorCalls, 1, 'served from the 30s shared cache');

    // Monotonic: an older print 61s later does not replace the newer one; an empty record keeps it; prior-day print keeps it.
    now += 61_000; vendor = () => p(102, '2026-12-06T21:05:00-05:00');
    assert.equal((await readNight(['A'], w, now)).A.price, 105);
    now += 31_000; vendor = () => ({ price: null, time: null });
    assert.equal((await readNight(['A'], w, now)).A.price, 105);
    now += 31_000; vendor = () => p(99, '2026-12-04T19:59:00-05:00');
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // Vendor error → stored print (200 path), never `unknown` while a print exists.
    now += 31_000; vendor = () => null;
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // A different instance (empty local memory) still gets the stored print on vendor error.
    _resetNightRouteForTest(); now += 31_000;
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // No night trade at all → none; vendor error with nothing stored → unknown.
    reset(); vendor = () => ({ price: null, time: null });
    assert.deepEqual((await readNight(['B'], w, now)).B, { status: 'none' });
    reset(); vendor = () => null;
    assert.deepEqual((await readNight(['B'], w, now)).B, { status: 'unknown' });

    // Shared store down → zero vendor calls; an instance serves only what it already confirmed.
    reset(); vendor = () => p(105, '2026-12-06T22:09:59-05:00');
    await readNight(['A'], w, now);
    storeDown = true; vendorCalls = 0; now += 60_000;
    const down = await readNight(['A', 'C'], w, now);
    assert.equal(vendorCalls, 0);
    assert.equal(down.A.price, 105);
    assert.deepEqual(down.C, { status: 'unknown' });

    // Budget: 5 instances × 30 symbols in one minute with a healthy store stay ≤ the shared cap.
    reset(); vendor = s => p(100 + s.length, '2026-12-06T22:00:00-05:00');
    const symbols = (n: number, k: number) => Array.from({ length: n }, (_, i) => `S${k}X${i}`);
    for (let k = 0; k < 5; k++) {
        _resetNightRouteForTest();
        for (let batch = 0; batch < 30; batch += 20) await readNight(symbols(30, k).slice(batch, batch + 20), w, now);
    }
    assert.ok(vendorCalls <= NIGHT_SHARED_PER_MIN, 'shared cap ' + vendorCalls);
    // Per-instance cap holds even when the shared counter is unreadable as a number.
    reset(); let sent = 0;
    for (let batch = 0; batch < 3; batch++) { await readNight(symbols(20, 9 + batch), w, now); sent = vendorCalls; }
    assert.ok(sent <= NIGHT_LOCAL_PER_MIN, 'local cap ' + sent);

    // PRE: a real 04:00+ trade from the vendor flips to pre and is remembered for the session.
    reset(); now = at('2026-12-07T04:16:00-05:00'); w = nightWindow(now)!;
    vendor = () => p(103, '2026-12-07T04:01:00-05:00');
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    vendorCalls = 0; now += 60_000;
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    assert.equal(vendorCalls, 0);
    // Between 04:00 and the first delayed PRE trade the night print is still served (the hold).
    reset(); vendor = () => p(102, '2026-12-07T03:52:00-05:00');
    now = at('2026-12-07T04:07:00-05:00');
    assert.equal((await readNight(['A'], w, now)).A.price, 102);
}

(async () => {
    const baseline = compareBaseline();
    boundaries();
    displayRules(baseline);
    preConfirmation();
    isolation();
    await server();
    Date.now = realNow;
    console.log('nightField: all passed (baseline 768/768)');
})().catch(e => { console.error(e); process.exit(1); });
