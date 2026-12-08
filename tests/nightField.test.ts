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
// The 12/6 21:00 ET window belongs to Monday 12/7; its previous regular session is Friday 12/4.
const night = { price: 102, time: '2026-12-06T21:00:00-05:00', ref: { price: 100, date: '2026-12-04' } };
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
    // Reference comes only from the vendor record's dated close, not from the page's own fields.
    assert.equal(calc({ ...base, regularCloseToday: 0, livePrice: 0, prevRegularClose: 0 }, night).activeExtPct, 2);
    for (const ref of [null, undefined, { price: 100, date: '2026-12-03' }, { price: 0, date: '2026-12-04' }]) {
        const r = calc(base, { ...night, ref });
        assert.deepEqual([r.activeExtLabel, r.activeExtPrice, r.activeExtPctKnown], ['NIGHT', 102, false], 'unverified reference → «—» ' + JSON.stringify(ref));
    }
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
    const t = at('2026-12-07T04:00:30-05:00');
    assert.equal(confirmedPreDate(null, { price: 103, priceTime: t, priceBasis: 'fair_value' }), undefined);
    assert.equal(confirmedPreDate(null, { price: 103, priceTime: t, priceBasis: null }), undefined);
    assert.equal(confirmedPreDate(null, { price: 103, priceTime: t, priceBasis: 'trade' }), '2026-12-07');
    assert.equal(confirmedPreDate(null, { price: 103, priceTime: at('2026-12-07T03:59:00-05:00'), priceBasis: 'trade' }), undefined);
    const polled = (extendedBasis: string | null, extendedTime = '2026-12-07T04:00:05-05:00') => ({ extendedPrice: 103, extendedTime, extendedBasis });
    assert.equal(confirmedPreDate(polled('trade'), null), '2026-12-07');
    assert.equal(confirmedPreDate(polled('trade', '2026-12-07T03:52:00-05:00'), null), undefined);
    for (const basis of ['quote_mid', 'fair_value', null]) assert.equal(confirmedPreDate(polled(basis), null), undefined, 'not a trade: ' + basis);
    now = at('2026-12-07T03:59:00-05:00');
    assert.equal(confirmedPreDate(polled('trade'), null), undefined, 'before 04:00');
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
let failSuffix = ''; // writes to keys ending with this fail
const ttls = new Map<string, number>();
let vendor: (s: string) => unknown = () => null;
mock('../src/services/redisClient', {
    mgetFromCacheStrict: async (keys: string[]) => { if (storeDown) throw Error('down'); return keys.map(k => store.has(k) ? store.get(k) : null); },
    setInCache: async (k: string, v: unknown, ttl: number) => { if (storeDown || (failSuffix && k.endsWith(failSuffix))) return false; store.set(k, v); ttls.set(k, ttl); return true; },
});
mock('../src/services/intrinioClient', {
    getNightLastTrade: async (s: string) => { vendorCalls++; await Promise.resolve(); return vendor(s); },
});
const { readNight, _resetNightRouteForTest, NIGHT_SHARED_PER_MIN, NIGHT_LOCAL_PER_MIN } = require('../src/services/nightRead');
const reset = () => { store.clear(); ttls.clear(); storeDown = false; failSuffix = ''; vendorCalls = 0; _resetNightRouteForTest(); };

async function server() {
    now = at('2026-12-06T22:10:00-05:00');
    let w = nightWindow(now)!;
    const p = (price: number, time: string) => ({ price, time });
    const raw = (price: number | null, time: string | null, extra: object = {}) =>
        ({ price, time, eodClose: 100, eodDate: '2026-12-04', regularLast: null, regularLastTime: null, ...extra });
    const fri = { price: 100, date: '2026-12-04' };

    // Fresh shared cache → no vendor call.
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00');
    assert.deepEqual((await readNight(['A'], w, now)).A, { ...p(105, '2026-12-06T22:09:59-05:00'), ref: fri });
    assert.equal(vendorCalls, 1);
    now += 10_000; await readNight(['A'], w, now);
    assert.equal(vendorCalls, 1, 'served from the 30s shared cache');

    // Monotonic: an older print 61s later does not replace the newer one; an empty record keeps it; prior-day print keeps it.
    now += 61_000; vendor = () => raw(102, '2026-12-06T21:05:00-05:00');
    assert.equal((await readNight(['A'], w, now)).A.price, 105);
    now += 31_000; vendor = () => raw(null, null);
    assert.equal((await readNight(['A'], w, now)).A.price, 105);
    now += 31_000; vendor = () => raw(99, '2026-12-04T19:59:00-05:00');
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // Vendor error → stored print (200 path), never `unknown` while a print exists.
    now += 31_000; vendor = () => null;
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // A different instance (empty local memory) still gets the stored print on vendor error.
    _resetNightRouteForTest(); now += 31_000;
    assert.equal((await readNight(['A'], w, now)).A.price, 105);

    // No night trade at all → none; vendor error with nothing stored → unknown.
    reset(); vendor = () => raw(null, null);
    assert.deepEqual((await readNight(['B'], w, now)).B, { status: 'none' });
    reset(); vendor = () => null;
    assert.deepEqual((await readNight(['B'], w, now)).B, { status: 'unknown' });

    // Shared store down → zero vendor calls; an instance serves only what it already confirmed.
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00');
    await readNight(['A'], w, now);
    storeDown = true; vendorCalls = 0; now += 60_000;
    const down = await readNight(['A', 'C'], w, now);
    assert.equal(vendorCalls, 0);
    assert.equal(down.A.price, 105);
    assert.deepEqual(down.C, { status: 'unknown' });

    // Budget: 5 instances × 30 symbols in one minute with a healthy store stay ≤ the shared cap.
    reset(); vendor = s => raw(100 + s.length, '2026-12-06T22:00:00-05:00');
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

    // Concurrent requests on one instance: the local cap is charged before any await.
    reset();
    await Promise.all([0, 1, 2].map(k => readNight(symbols(20, 20 + k), w, now)));
    assert.ok(vendorCalls <= NIGHT_LOCAL_PER_MIN, 'concurrent local cap ' + vendorCalls);
    // Same symbol from concurrent requests: one vendor call.
    reset();
    await Promise.all([readNight(['Q'], w, now), readNight(['Q'], w, now), readNight(['Q'], w, now)]);
    assert.equal(vendorCalls, 1, 'single flight');

    // Vendor error is a check too: no second call within 30s (shared and local).
    reset(); vendor = () => null;
    await readNight(['E'], w, now); now += 10_000; await readNight(['E'], w, now);
    assert.equal(vendorCalls, 1, 'error respects 30s');
    _resetNightRouteForTest(); now += 5_000; await readNight(['E'], w, now);
    assert.equal(vendorCalls, 1, 'other instance sees the recorded check');

    // Print on instance 1, empty record later on instance 2 → the print stays.
    reset(); vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    now = at('2026-12-06T22:31:00-05:00');
    await readNight(['F'], w, now);
    _resetNightRouteForTest(); now += 31_000; vendor = () => raw(null, null);
    assert.equal((await readNight(['F'], w, now)).F.price, 106, 'empty after print, other instance');
    // Budget counter cannot be written → no vendor call.
    reset(); failSuffix = String(Math.floor(now / 60_000)); vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    assert.deepEqual((await readNight(['Z'], w, now)).Z, { status: 'unknown' });
    assert.equal(vendorCalls, 0, 'uncharged budget → no call');
    // Save failed, then empty on the same instance → the print stays.
    reset(); failSuffix = ':q'; vendor = () => raw(107, '2026-12-06T22:30:00-05:00');
    await readNight(['G'], w, now); now += 31_000; vendor = () => raw(null, null);
    assert.equal((await readNight(['G'], w, now)).G.price, 107, 'empty after failed save');
    // A newer print without a dated close keeps the earlier verified reference.
    reset(); vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    await readNight(['H'], w, now); now += 31_000;
    vendor = () => raw(108, '2026-12-06T22:31:00-05:00', { eodDate: '2026-12-03' });
    assert.deepEqual((await readNight(['H'], w, now)).H, { price: 108, time: '2026-12-06T22:31:00-05:00', ref: fri });
    // Reference fallback: last regular trade of the previous session; wrong date → null.
    reset(); vendor = () => raw(106, '2026-12-06T22:30:00-05:00', { eodDate: '2026-12-03', regularLast: 99, regularLastTime: '2026-12-04T20:59:59Z' });
    assert.deepEqual((await readNight(['I'], w, now)).I.ref, { price: 99, date: '2026-12-04' });
    reset(); vendor = () => raw(106, '2026-12-06T22:30:00-05:00', { eodDate: '2026-12-03', regularLast: 99, regularLastTime: '2026-12-03T20:59:59Z' });
    assert.equal((await readNight(['J'], w, now)).J.ref, null);
    // Stored keys outlive the window despite −10% TTL jitter.
    const life = ttls.get(`app:night:v4:${w.date}:J:c`)!;
    assert.ok(life * 0.9 * 1000 > w.end - now, 'ttl ' + life);

    // PRE: a real 04:00+ trade from the vendor flips to pre and is remembered for the session.
    reset(); now = at('2026-12-07T04:16:00-05:00'); w = nightWindow(now)!;
    vendor = () => raw(103, '2026-12-07T04:01:00-05:00');
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    vendorCalls = 0; now += 60_000;
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    assert.equal(vendorCalls, 0);
    assert.ok(ttls.get(`app:night:v4:${w.date}:A:pre`)! * 0.9 * 1000 > w.end - now, 'PRE marker ttl');
    // PRE detected but the store write failed: this instance still remembers it, even with the store down.
    reset(); failSuffix = ':pre'; vendor = () => raw(103, '2026-12-07T04:01:00-05:00');
    assert.deepEqual((await readNight(['K'], w, now)).K, { pre: true });
    storeDown = true; vendorCalls = 0; now += 60_000;
    assert.deepEqual((await readNight(['K'], w, now)).K, { pre: true });
    assert.equal(vendorCalls, 0);
    // Between 04:00 and the first delayed PRE trade the night print is still served (the hold).
    reset(); vendor = () => raw(102, '2026-12-07T03:52:00-05:00');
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
