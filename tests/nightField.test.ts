// Offline only. ts-node --transpile-only -r tsconfig-paths/register (CommonJS, node resolution).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import * as display from '../src/utils/calcPriceDisplay';
import { nightWindow, isNightPrint, confirmedPreDate, latestNightQuote } from '../src/lib/nightQuote';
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

// activeExtNightLive (12/9, style only) is false without a NIGHT quote; the rest must match the baseline.
const noNight = (r: any) => { const { activeExtNightLive, ...rest } = r; assert.strictEqual(activeExtNightLive, false); return rest; };
const strip = (r: any) => { const { activeExtNightLive, ...rest } = r; return rest; }; // origin/main has no such field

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
                    assert.equal(JSON.stringify(noNight(calc(row))), JSON.stringify(strip(baseline(row))));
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
    assert.equal(b.activeExtCarry, true, 'NIGHT card uses the closed style');
    assert.equal(b.activeExtNightLive, true, '12/9: night session trading → colored label');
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
    assert.equal(calc(pre, night).activeExtNightLive, false, '12/9: held value after 04:00 stays gray');
    // A PRE price in the input (quote mid-point, fair value) does not end the hold: only the caller's
    // trade-confirmed PRE does, by not passing the night quote — then the output is the baseline.
    const midPre = { ...pre, liveExtPrice: 103, liveExtLabel: 'PRE', liveExtTime: '2026-12-07T04:00:31-05:00' };
    assert.deepEqual([calc(midPre, night).activeExtLabel, calc(midPre, night).activeExtPrice], ['NIGHT', 102], 'quote_mid PRE keeps NIGHT');
    assert.equal(JSON.stringify(noNight(calc(midPre))), JSON.stringify(strip(baseline(midPre))), 'confirmed PRE → caller drops NIGHT → baseline');
    assert.equal(calc({ ...pre, extended: { prePrice: 108, preTime: '2026-12-04T08:00:00-05:00' } }, night).activeExtLabel, 'NIGHT', 'old PRE is not today');
    now = at('2026-12-12T20:30:00-05:00');
    assert.equal(calc(base, night).activeExtLabel, baseline(base).activeExtLabel, 'Saturday: no night session');
    // Sub-millisecond trade times: the later trade wins in either arrival order.
    now = at('2026-12-06T22:05:00-05:00');
    const wn = nightWindow(now)!;
    const t1 = { price: 100, time: '2026-12-06T22:00:00.123100-05:00' }, t2 = { price: 102, time: '2026-12-06T22:00:00.123900-05:00' };
    assert.equal(latestNightQuote(t1, t2, wn, now)?.price, 102, 'later sub-ms print wins');
    assert.equal(latestNightQuote(t2, t1, wn, now)?.price, 102, 'earlier sub-ms print does not replace');
    assert.equal(latestNightQuote(t1, { ...t1, price: 101 }, wn, now)?.price, 100, 'identical time keeps the first');
    const withRef = { price: 100, time: '2026-12-06T22:00:00.123100000000-05:00', ref: { price: 98, date: '2026-12-04' } };
    assert.equal(latestNightQuote(withRef, { price: 100, time: '2026-12-06T22:00:00.1231000000000-05:00' }, wn, now)?.ref?.price, 98, 'trailing zeros: same trade, verified close kept');
    assert.equal(latestNightQuote({ price: 100, time: '2026-12-07T03:00:00.1239Z' }, { price: 102, time: '2026-12-06T22:00:00.12310-05:00' }, wn, now)?.price, 100, 'zones compared by instant');
    // Unknown NIGHT change → the card's background curve is neutral, not green.
    assert.match(source('src/app/[locale]/app-view/cmd/page.tsx'), /neutral=\{badge\.activeExtType === 'NIGHT' && !badge\.activeExtPctKnown\}/);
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
    // The ticker route's live PRE price is its last trade inside today's PRE window: it confirms.
    const tick = (preKind: string, preTime = '2026-12-07T04:00:31-05:00') => ({ prePrice: 103, preTime, preKind });
    assert.equal(confirmedPreDate(null, null, now, nightWindow(now), tick('live')), '2026-12-07', 'ticker live PRE trade');
    assert.equal(confirmedPreDate(null, null, now, nightWindow(now), tick('close')), undefined);
    assert.equal(confirmedPreDate(null, null, now, nightWindow(now), tick('live', '2026-12-07T03:50:00-05:00')), undefined);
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
const sendTimes: number[] = [];
let vendorEntered = 0;
const holdFor = new Map<string, Promise<void>>(); // per-symbol vendor holds
let storeDown = false;
let vendorCalls = 0;
let failSuffix = ''; // writes to keys ending with this fail
const ttls = new Map<string, number>();
let vendor: (s: string) => unknown = () => null;
let vendorHold: Promise<void> | null = null; // when set, vendor responses wait for it
let mgetHold: Promise<void> | null = null; // when set, shared-store reads wait for it
const budgetDelays: number[] = []; // each shared-counter write waits the next delay (real ms)
mock('../src/services/redisClient', {
    mgetFromCacheStrict: async (keys: string[]) => { if (mgetHold && keys.length > 1) await mgetHold; if (storeDown) throw Error('down'); return keys.map(k => store.has(k) ? store.get(k) : null); },
    setInCache: async (k: string, v: unknown, ttl: number) => {
        if (k.includes(':budget:') && budgetDelays.length) { const d = budgetDelays.shift()!; await new Promise(r => setTimeout(r, d)); }
        if (storeDown || (failSuffix && k.endsWith(failSuffix))) return false; store.set(k, v); ttls.set(k, ttl); return true; },
});
mock('../src/services/intrinioClient', {
    // onSend marks the actual fetch: here, after any simulated queue wait (vendorHold).
    getNightLastTrade: async (s: string, end: number, onSend?: () => void) => {
        vendorEntered++; await Promise.resolve(); if (vendorHold) await vendorHold; if (holdFor.has(s)) await holdFor.get(s);
        if (Date.now() >= end - 1000) return null; // same deadline margin as the real hook
        vendorCalls++; sendTimes.push(now); onSend?.(); return vendor(s);
    },
    peekOfficialSessionClose: async (s: string, date: string, prev: string) => { officialCalls.push([s, date, prev]); return official(s, date, prev); },
});
const officialDefault = (_s: string, date: string, prev: string) => (date === '2026-12-04' && prev === '2026-12-03' ? { close: 100, prevClose: 98 } : null);
let official: (s: string, date: string, prev: string) => any = officialDefault;
const officialCalls: Array<[string, string, string]> = [];
const { readNight, _resetNightRouteForTest, NIGHT_SHARED_PER_MIN, NIGHT_LOCAL_PER_MIN } = require('../src/services/nightRead');
const reset = () => { store.clear(); ttls.clear(); sendTimes.length = 0; storeDown = false; failSuffix = ''; vendorHold = null; mgetHold = null; budgetDelays.length = 0; holdFor.clear(); vendorCalls = 0; official = officialDefault; officialCalls.length = 0; _resetNightRouteForTest(); };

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

    // Reference = official close of previousSession from the EOD store, even when the vendor's eod_close has not rolled.
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00', { eodClose: 98, eodDate: '2026-12-03' });
    assert.deepEqual((await readNight(['A'], w, now)).A, { ...p(105, '2026-12-06T22:09:59-05:00'), ref: fri });
    assert.deepEqual(officialCalls, [['A', '2026-12-04', '2026-12-03']]);
    assert.equal(vendorCalls, 1, 'the official close read costs no vendor call');
    // One source only: a vendor eod_close with the matching date is not used; store missing → no reference («—»).
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00', { eodClose: 101, eodDate: '2026-12-04' });
    official = () => null;
    assert.deepEqual((await readNight(['A'], w, now)).A, { ...p(105, '2026-12-06T22:09:59-05:00'), ref: null });
    // Store read failure → no reference, the print is still served.
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00');
    official = () => { throw Error('down'); };
    assert.deepEqual((await readNight(['A'], w, now)).A, { ...p(105, '2026-12-06T22:09:59-05:00'), ref: null });
    // A later check of the same print with the reference now available upgrades null → reference (never the reverse).
    now += 31_000; official = officialDefault;
    assert.deepEqual((await readNight(['A'], w, now)).A.ref, fri);
    now += 31_000; official = () => null;
    assert.deepEqual((await readNight(['A'], w, now)).A.ref, fri, 'a later null never drops the stored reference');
    now -= 62_000;
    reset(); vendor = () => raw(105, '2026-12-06T22:09:59-05:00');
    await readNight(['A'], w, now);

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

    // No print (no night trade, or vendor error with nothing stored) → unknown.
    reset(); vendor = () => raw(null, null);
    assert.deepEqual((await readNight(['B'], w, now)).B, { status: 'unknown' });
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
    // A request arriving while this instance's check is in flight joins it (no early «unknown»).
    reset(); vendor = () => raw(102, '2026-12-06T22:00:00-05:00');
    let open!: () => void; vendorHold = new Promise(r => { open = r; });
    const first = readNight(['R'], w, now);
    vendorEntered = 0;
    for (let i = 0; i < 100 && vendorEntered === 0; i++) await new Promise(r => setImmediate(r));
    assert.equal(vendorEntered, 1);
    const second = readNight(['R'], w, now);
    await new Promise(r => setImmediate(r)); open();
    const [r1, r2] = await Promise.all([first, second]);
    assert.deepEqual([r1.R.price, r2.R.price, vendorCalls], [102, 102, 1], 'joined in-flight check');
    // The 30-in-60s cap is timed by the actual fetch, even when the fetch leaves late (queue/cache wait).
    reset();
    const t0 = now;
    let go!: () => void; vendorHold = new Promise(r => { go = r; });
    const wave = Promise.all([readNight(symbols(20, 40), w, now), readNight(symbols(10, 41), w, now)]);
    await new Promise(r => setImmediate(r));
    now = t0 + 1000; go(); await wave; vendorHold = null;
    now = t0 + 60_000; await readNight(symbols(20, 42), w, now);
    for (let i = 0; i < sendTimes.length; i++) {
        const inWindow = sendTimes.filter(x => x >= sendTimes[i] && x < sendTimes[i] + 60_000).length;
        assert.ok(inWindow <= NIGHT_LOCAL_PER_MIN, 'rolling window ' + inWindow);
    }
    now = t0 + 62_500; const before = vendorCalls;
    await readNight(symbols(20, 43), w, now);
    assert.ok(vendorCalls > before, 'room returns after the window');
    // PRE confirmed by another request while this one waited on the store → this one answers PRE too.
    reset(); now = at('2026-12-07T04:16:00-05:00'); { const w2 = nightWindow(now)!;
        vendor = () => raw(103, '2026-12-07T04:01:00-05:00');
        let release!: () => void; mgetHold = new Promise(r => { release = r; });
        const late = readNight(['P', 'X'], w2, now);
        mgetHold = null;
        assert.deepEqual((await readNight(['P'], w2, now)).P, { pre: true });
        vendor = () => raw(102, '2026-12-07T03:50:00-05:00');
        release();
        assert.deepEqual((await late).P, { pre: true }, 'late request sees PRE');
        // A check that found nothing, completed while another request waited → unknown.
        reset(); vendor = () => raw(null, null);
        mgetHold = new Promise(r => { release = r; });
        const late2 = readNight(['N'], w2, now);
        mgetHold = null;
        assert.deepEqual((await readNight(['N'], w2, now)).N, { status: 'unknown' });
        release();
        assert.deepEqual((await late2).N, { status: 'unknown' });
        // PRE marker from the store seen by a second request while the first one's check was in flight:
        // the first request answers PRE too (never NIGHT after PRE on one instance).
        reset(); vendor = () => raw(102, '2026-12-07T03:50:00-05:00');
        let go2!: () => void; vendorHold = new Promise(r => { go2 = r; });
        const firstReq = readNight(['M', 'M2'], w2, now);
        vendorEntered = 0; for (let i = 0; i < 100 && vendorEntered < 2; i++) await new Promise(r => setImmediate(r));
        store.set(`app:night:v5:${w2.date}:M:pre`, true);
        assert.deepEqual((await readNight(['M'], w2, now)).M, { pre: true });
        go2(); vendorHold = null;
        assert.deepEqual((await firstReq).M, { pre: true }, 'first request also PRE');
        // No vendor call once the window has ended while the request waited.
        reset(); now = w2.end - 10;
        mgetHold = new Promise(r => { release = r; });
        const edge = readNight(['E2'], w2, now);
        now = w2.end + 20; release(); await edge;
        assert.equal(vendorCalls, 0, 'no call after 09:30');
    }
    now = t0; w = nightWindow(now)!;

    // A shared check stamp from the future (skew) with a failing shared write: this instance's own
    // send still spaces its calls.
    reset(); failSuffix = ':c'; vendor = () => raw(null, null);
    store.set(`app:night:v5:${w.date}:V:c`, { at: now + 7100, empty: false });
    await readNight(['V'], w, now); now += 100; await readNight(['V'], w, now);
    assert.equal(vendorCalls, 1, 'local send respected despite a future shared stamp');
    // A batch that read an older print answers with the newer print this instance got meanwhile.
    reset();
    { const b0 = now; const kA = `app:night:v5:${w.date}:A`;
        store.set(kA + ':q', { price: 100, time: '2026-12-06T22:00:00-05:00', ref: fri });
        store.set(kA + ':c', { at: b0 - 25_000, empty: false });
        let goB!: () => void; holdFor.set('B', new Promise(r => { goB = r; }));
        vendor = sym => sym === 'A' ? raw(104, '2026-12-06T22:10:00-05:00') : raw(101, '2026-12-06T22:01:00-05:00');
        const batch = readNight(['A', 'B'], w, now);
        await new Promise(r => setImmediate(r));
        now = b0 + 6000;
        assert.equal((await readNight(['A'], w, now)).A.price, 104);
        goB();
        assert.equal((await batch).A.price, 104, 'batch does not answer the older print');
    }
    // «none» is not repeated after a failed check (vendor error / body without trade fields).
    reset(); vendor = () => raw(null, null);
    assert.deepEqual((await readNight(['U'], w, now)).U, { status: 'unknown' });
    now += 31_000; vendor = () => null;
    assert.deepEqual((await readNight(['U'], w, now)).U, { status: 'unknown' });
    now += 100;
    assert.deepEqual((await readNight(['U'], w, now)).U, { status: 'unknown' }, 'no stale none');

    // Same, when the shared write of the failed check also fails (the old shared «empty» has expired).
    reset(); vendor = () => raw(null, null);
    assert.deepEqual((await readNight(['U2'], w, now)).U2, { status: 'unknown' });
    now += 31_000; vendor = () => null; failSuffix = ':c';
    assert.deepEqual((await readNight(['U2'], w, now)).U2, { status: 'unknown' });
    now += 100;
    assert.deepEqual((await readNight(['U2'], w, now)).U2, { status: 'unknown' }, 'expired shared empty not reused');
    // A batch that decided «none» earlier does not answer «none» after a newer failed check here.
    reset(); vendor = () => raw(null, null);
    { const c0 = now;
        assert.deepEqual((await readNight(['A3'], w, now)).A3, { status: 'unknown' });
        now = c0 + 29_900;
        let goB!: () => void; holdFor.set('B3', new Promise(r => { goB = r; }));
        const batch = readNight(['A3', 'B3'], w, now);
        await new Promise(r => setImmediate(r));
        now = c0 + 30_100; vendor = () => null;
        assert.deepEqual((await readNight(['A3'], w, now)).A3, { status: 'unknown' });
        goB();
        assert.deepEqual((await batch).A3, { status: 'unknown' }, 'batch none withdrawn');
    }

    // Minute boundary: calls are charged to the minute they leave in (and the next one near the edge),
    // so one minute of vendor sends across instances stays within the shared cap.
    reset();
    { const base = Math.floor(now / 60_000) * 60_000 + 60_000 * 5; now = base + 59_900;
        let release!: () => void; mgetHold = new Promise(r => { release = r; });
        const crossing = readNight(symbols(20, 60), w, now);
        mgetHold = null; now = base + 60_050; release(); await crossing;
        now = base + 61_000;
        for (let i = 0; i < 6; i++) { _resetNightRouteForTest(); await readNight(symbols(20, 61 + i), w, now); }
        const inMinute = sendTimes.filter(x => x >= base + 60_000 && x < base + 120_000).length;
        assert.ok(inMinute <= NIGHT_SHARED_PER_MIN, 'sends in one minute ' + inMinute);
        // Near the edge (last 5s, the hook's deadline) a request is charged to both minutes.
        reset(); now = base + 180_000 + 55_000;
        await readNight(symbols(10, 70), w, now);
        const m = Math.floor(now / 60_000);
        assert.deepEqual([store.get(`app:night:budget:v4:${m}`), store.get(`app:night:budget:v4:${m + 1}`)], [10, 10]);
        // Same instance, two concurrent requests reading the same stored counter: they do not both spend it.
        reset(); now = base + 240_000 + 10_000;
        store.set(`app:night:budget:v4:${Math.floor(now / 60_000)}`, 110);
        await Promise.all([readNight(symbols(10, 80), w, now), readNight(symbols(10, 81), w, now)]);
        assert.equal(vendorCalls, 10, 'concurrent requests share the remaining room');
        // A call charged to one minute that could not leave before it ends is dropped, not sent later.
        reset(); now = base + 300_000 + 54_000;
        let go4!: () => void; vendorHold = new Promise(r => { go4 = r; });
        const late = readNight(symbols(20, 82), w, now);
        await new Promise(r => setImmediate(r)); now = base + 300_000 + 60_500; go4(); await late; vendorHold = null;
        assert.equal(vendorCalls, 0, 'no send after the charged minute');
        // Same instance, two counter writes finishing out of order (the first one slow): the stored
        // counter ends at the higher value, so a fresh instance sees the room actually used.
        reset(); now = base + 360_000 + 10_000;
        { const m = Math.floor(now / 60_000); store.set(`app:night:budget:v4:${m}`, 100);
            budgetDelays.push(30, 0);
            await readNight(symbols(10, 83), w, now); await readNight(symbols(10, 84), w, now);
            await new Promise(r => setTimeout(r, 80));
            assert.equal(store.get(`app:night:budget:v4:${m}`), 120, 'counter never written back down');
            _resetNightRouteForTest(); const before = vendorCalls;
            await readNight(symbols(10, 85), w, now);
            assert.equal(vendorCalls - before, 0, 'new instance sees the minute full');
        }
        // A counter read that outlasted the next minute: that minute was never read → no calls, no write.
        reset(); now = base + 420_000 + 59_900;
        { let release!: () => void; mgetHold = new Promise(r => { release = r; });
            const slowRead = readNight(symbols(5, 86), w, now);
            mgetHold = null; now = base + 420_000 + 120_001; release(); await slowRead;
            assert.equal(vendorCalls, 0, 'unread minute gets no calls');
            assert.equal(store.has(`app:night:budget:v4:${Math.floor(now / 60_000)}`), false, 'unread minute not overwritten');
        }
        // Polling at 58.3s with a 750ms store read: the call still leaves (charged to both minutes),
        // every minute — no run of refused calls.
        reset(); vendor = () => raw(103, '2026-12-06T22:09:59-05:00');
        for (let i = 0; i < 3; i++) {
            _resetNightRouteForTest(); now = base + 480_000 + i * 60_000 + 58_300;
            let rel!: () => void; mgetHold = new Promise(r => { rel = r; });
            const polled = readNight(['EDGE'], w, now);
            mgetHold = null; now += 750; rel();
            assert.equal(((await polled).EDGE as any)?.price, 103, 'edge poll ' + i);
            store.delete(`app:night:v5:${w.date}:EDGE:c`);
        }
        assert.equal(vendorCalls, 3, 'one call per minute at the edge');
        // Clock stepped back across the minute between the read and the decision: the earlier minute
        // was not read → no call, and its counter (full) is not overwritten.
        reset(); now = base + 720_000 + 1;
        { const m = Math.floor(now / 60_000); store.set(`app:night:budget:v4:${m - 1}`, 120);
            let rel!: () => void; mgetHold = new Promise(r => { rel = r; });
            const back = readNight(symbols(3, 87), w, now);
            mgetHold = null; now -= 12; rel(); await back;
            assert.equal(vendorCalls, 0, 'stepped-back minute gets no calls');
            assert.equal(store.get(`app:night:budget:v4:${m - 1}`), 120, 'stepped-back minute not overwritten');
        }
        now = base;
    }

    // The 30s spacing counts from the actual send: a send that left 3s late, with the shared check
    // write failing, is not repeated 27s later on this instance. (≥4s late it is refused by the hook.)
    reset(); failSuffix = ':c'; vendor = () => raw(null, null);
    { const s0 = now; let go3!: () => void; vendorHold = new Promise(r => { go3 = r; });
        const slow = readNight(['W'], w, now);
        await new Promise(r => setImmediate(r)); now = s0 + 3000; go3(); await slow; vendorHold = null;
        assert.equal(vendorCalls, 1);
        now = s0 + 30_001; await readNight(['W'], w, now);
        assert.equal(vendorCalls, 1, 'spacing from actual send');
        now = s0 + 33_001; await readNight(['W'], w, now);
        assert.equal(vendorCalls, 2);
    }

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
    // The shared counter is advisory: a failed counter write does not block, the local cap still holds.
    reset(); failSuffix = String(Math.floor(now / 60_000)); vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    assert.equal((await readNight(['Z'], w, now)).Z.price, 106);
    await readNight(symbols(20, 50), w, now); await readNight(symbols(20, 51), w, now);
    assert.ok(vendorCalls <= NIGHT_LOCAL_PER_MIN, 'local cap without shared counter ' + vendorCalls);
    // Save failed, then empty on the same instance → the print stays.
    reset(); failSuffix = ':q'; vendor = () => raw(107, '2026-12-06T22:30:00-05:00');
    await readNight(['G'], w, now); now += 31_000; vendor = () => raw(null, null);
    assert.equal((await readNight(['G'], w, now)).G.price, 107, 'empty after failed save');
    // No official close for previousSession in the store → no reference («—»).
    reset(); official = () => null; vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    await readNight(['H'], w, now); now += 31_000;
    vendor = () => raw(108, '2026-12-06T22:31:00-05:00', { eodDate: '2026-12-03' });
    const h = (await readNight(['H'], w, now)).H;
    assert.deepEqual(h, { price: 108, time: '2026-12-06T22:31:00-05:00', ref: null });
    assert.equal(calc(base, h).activeExtPctKnown, false);
    // Only the official close counts — the last regular trade is not used as a reference.
    reset(); official = () => null; vendor = () => raw(106, '2026-12-06T22:30:00-05:00', { eodDate: '2026-12-03', regularLast: 99, regularLastTime: '2026-12-04T20:59:59Z' });
    assert.equal((await readNight(['I'], w, now)).I.ref, null);
    // Same print seen first without, then with the official close → the official close is kept.
    now += 31_000; official = officialDefault; vendor = () => raw(106, '2026-12-06T22:30:00-05:00');
    assert.deepEqual((await readNight(['I'], w, now)).I.ref, fri);
    reset(); official = () => null; vendor = () => raw(106, '2026-12-06T22:30:00-05:00', { eodDate: '2026-12-03' });
    assert.equal((await readNight(['J'], w, now)).J.ref, null);
    // Stored keys outlive the window despite −10% TTL jitter.
    const life = ttls.get(`app:night:v5:${w.date}:J:c`)!;
    assert.ok(life * 0.9 * 1000 > w.end - now, 'ttl ' + life);

    // PRE: a real 04:00+ trade from the vendor flips to pre and is remembered for the session.
    reset(); now = at('2026-12-07T04:16:00-05:00'); w = nightWindow(now)!;
    vendor = () => raw(103, '2026-12-07T04:01:00-05:00');
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    vendorCalls = 0; now += 60_000;
    assert.deepEqual((await readNight(['A'], w, now)).A, { pre: true });
    assert.equal(vendorCalls, 0);
    assert.ok(ttls.get(`app:night:v5:${w.date}:A:pre`)! * 0.9 * 1000 > w.end - now, 'PRE marker ttl');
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

// 7. App hook memory: a NIGHT print confirmed this night survives leaving and re-opening the stock.
function hookMemory() {
    now = at('2026-12-07T04:01:00-05:00');
    const w = nightWindow(now)!;
    const { memory, preMemory, fromMemory } = require('../src/hooks/useNightQuote')._nightMemoryForTest;
    memory.clear(); preMemory.clear();
    memory.set('A', night);
    const onB = fromMemory({}, ['B'], w, now);
    assert.deepEqual(onB, {}, 'B shows nothing of A');
    const backOnA = fromMemory(onB, ['A'], w, now);
    assert.deepEqual(backOnA, { A: night }, 'A restored after the round trip');
    assert.equal(fromMemory(backOnA, ['A'], w, now), backOnA, 'unchanged state object (no re-render loop)');
    preMemory.set('A', w.date);
    assert.deepEqual(fromMemory(backOnA, ['A'], w, now), {}, 'PRE confirmed → no NIGHT');
    // A PRE trade the app confirmed (WS/quotes/ticker) is remembered across screens as well.
    const hook = require('../src/hooks/useNightQuote');
    preMemory.clear(); memory.set('A', night);
    hook.markNightPre('a', w.date);
    assert.equal(hook.nightPreSeen('A', w.date), true);
    assert.deepEqual(fromMemory({}, ['A'], w, now), {}, 're-opening after app-confirmed PRE shows no NIGHT');
    const cmd = source('src/app/[locale]/app-view/cmd/page.tsx');
    assert.match(cmd, /markNightPre\(ticker, confirmed\)/);
    assert.match(cmd, /!nightPreSeen\(nightSym, nightSession\.date\)/);
    // During a stock switch the card still draws the previous stock: NIGHT follows that stock.
    assert.match(cmd, /const nightSym = data\?\.ticker \|\| '';/);
    assert.match(cmd, /useNightQuote\(showNight \? \[nightSym\] : \[\]\)/);
    // A request that never answers is given up, so the 60s refresh keeps going.
    assert.match(source('src/hooks/useNightQuote.ts'), /const giveUp = setTimeout\(\(\) => req\.abort\(\), 20_000\);[\s\S]*clearTimeout\(giveUp\)/);
    now = at('2026-12-07T21:05:00-05:00');
    preMemory.clear(); memory.set('A', night);
    assert.deepEqual(fromMemory({}, ['A'], nightWindow(now)!, now), {}, 'a previous night is not restored');
}

(async () => {
    const baseline = compareBaseline();
    hookMemory();
    boundaries();
    displayRules(baseline);
    preConfirmation();
    isolation();
    await server();
    Date.now = realNow;
    console.log('nightField: all passed (baseline 768/768)');
})().catch(e => { console.error(e); process.exit(1); });
