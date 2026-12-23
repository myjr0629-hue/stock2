import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { signalFunnelSrc, signalTapPath } from '../src/lib/app/signalTap';
import { FUNNEL_SRCS } from '../src/lib/app/funnelSchema';
import { pushCopyOf } from '../src/lib/signals/copy';
import { SIG_KEYS, devKey, byPriority, chooseForDevice } from '../src/lib/signals/plan';
import { runSignals } from '../src/lib/signals/run';
import { detectMoveWhy, fitWhyBody, moveSession, nearMorningPush, type MoveQuote } from '../src/lib/signals/why';
import { SIG_LOCALES, type Loc, type LocText } from '../src/lib/signals/types';
import type { PublicMove } from '../src/services/watchlistMovePublic';
import { AND_TOKEN, IOS_TOKEN, IOS_TOKEN2, FakeKv, FakeSender, FakeStore, deps, fakeReaders } from './_signalsFixtures';

const day = '2026-12-22';
const utc = (hm: string, date = day) => Date.parse(date + 'T' + hm + ':00Z');
const pre = utc('10:20'), reg = utc('16:20'), close = utc('23:20');
const sector = {
    ko: '미 하원이 반도체 수출 규제 법안을 통과시키자 반도체주가 하락했습니다.',
    en: 'Chip stocks fell after the House passed a bill restricting chip exports.',
    ja: '米下院が半導体の輸出規制法案を可決し、半導体株が下落しました。',
};
const rise = {
    ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.',
    en: 'Shares rose after quarterly sales beat Wall Street estimates.',
    ja: '四半期売上高が市場予想を上回り、株価が上昇しました。',
};
const loss = {
    ko: '주요 고객이 주문을 취소했다는 소식에 주가가 내렸습니다.',
    en: 'Shares fell after a major customer canceled an order for chips.',
    ja: '主要顧客が発注を取り消したとの報道で株価が下落しました。',
};
function move(ticker: string, now: number, change = -5, text: LocText = sector): PublicMove {
    return { ticker, date: day, session: moveSession(now)!, at: now - 60_000, until: now + 3600_000, change, text,
        cause: text === sector ? 'sector' : 'company', sources: [{ title: text.en, source: 'News', publishedAt: new Date(now - 120_000).toISOString() }] };
}
const quote = (now: number, change: number): MoveQuote => ({ date: day, session: moveSession(now)!, at: now, change });

function setup(now = reg, tz = 'America/New_York') {
    const store = new FakeStore(), kv = new FakeKv(), sender = new FakeSender(), readers = fakeReaders({});
    const moves: Record<string, PublicMove> = {}, quotes = new Map<string, MoveQuote>();
    const calls: string[][] = [];
    const d = deps(store, kv, readers, sender, { line: async () => { calls.push(['ai']); throw Error(); } });
    d.readers.moves = async () => moves;
    d.readers.moveQuotes = async ts => { calls.push(ts); return quotes; };
    const add = (t: string, pct: number, text = sector) => {
        moves[t] = move(t, now, pct, text);
        quotes.set(t, quote(now, pct));
    };
    const device = (id: string, loc: Loc, zone: string, tickers: string[], opts = {}) =>
        store.addDevice(id, { locale: loc, tz: zone, watchlist: { t: tickers }, ...opts });
    add('NVDA', -5);
    device(IOS_TOKEN, 'ko', tz, ['NVDA', 'AMD', 'MU', 'INTC', 'AAPL']);
    store.m.set(SIG_KEYS.mode, 'live');
    kv.m.set(SIG_KEYS.whyOn, 1);
    const run = (time = now, preview = false) => runSignals(d, { now: time, kind: preview ? 'preview' : 'cron', phase: 'why', ai: true });
    return { store, kv, sender, calls, moves, quotes, add, device, d, run };
}

test('4% before rounding on both observations, direction, session, date and freshness', () => {
    for (const sign of [-1, 1]) {
        const m = move('MU', reg, sign * 4, sign > 0 ? rise : loss);
        const q = quote(reg, sign * 4);
        assert.equal(detectMoveWhy(m, q, reg)?.score, 4);
        for (const change of [NaN, Infinity, -sign * 6, sign * 3.999, 0]) {
            assert.equal(detectMoveWhy(m, { ...q, change }, reg), null);
            assert.equal(detectMoveWhy({ ...m, change }, q, reg), null);
        }
        for (const invalid of [undefined, { ...q, date: '2026-12-21' }, quote(pre, 5), { ...q, at: reg - 301_000 }, { ...q, at: reg + 1 }])
            assert.equal(detectMoveWhy(m, invalid, reg), null);
        assert.equal(detectMoveWhy({ ...m, sources: [] }, q, reg), null);
        assert.equal(detectMoveWhy({ ...m, until: reg }, q, reg), null);
    }
});

test('English body keeps the first complete clause', () => {
    assert.equal(fitWhyBody('Chip stocks fell as Congress passed a chip-export control bill; Nvidia dropped with the group.', 'en', -4), 'Chip stocks fell as Congress passed a chip-export control bill.');
    assert.equal(fitWhyBody('Chip stocks fell after the House passed a bill tightening AI chip export controls on China, dragging AMD lower with the group.', 'en', -7), 'Chip stocks fell after the House passed a bill tightening AI chip export controls on China.');
});

test('mega caps alert from 3%, everything else from 4%', () => {
    for (const [t, change, ok] of [['NVDA', -3.05, true], ['NVDA', -2.95, false], ['TSLA', -3.5, false], ['AMD', -3.9, false], ['AAPL', -3.2, true]] as const)
        assert.equal(!!detectMoveWhy(move(t, reg, change, loss), quote(reg, change), reg), ok, t + change);
});

test('switch is opt-in, dry still shows exact device copy without writes, AI or send', async () => {
    const x = setup();
    x.kv.m.delete(SIG_KEYS.whyOn);
    await x.run();
    assert.deepEqual(x.calls, []);
    x.add('AMD', -4.3);
    const preview = await x.run(reg, true);
    assert.equal(preview.signals[0].enabled, false);
    assert.match(preview.plan[0].copy![0].title, /외 1종목/);
    x.store.m.set(SIG_KEYS.mode, 'dry');
    assert.equal((await x.run()).plan[0].chosen.length, 1);
    assert.deepEqual(x.calls, [['AMD', 'NVDA'], ['AMD', 'NVDA']]);
    assert.deepEqual([x.store.writes, x.kv.writes, x.sender.calls], [[], [], 0]);
});

test('one batch, per-device grouping and reranking, exact Flow and funnel, free and PRO', async () => {
    const x = setup();
    x.add('AMD', -7);
    x.add('MU', -4);
    x.add('INTC', -4.2, loss);
    x.add('AAPL', -4.5);
    x.moves.AAPL.sources[0].title = 'Banks fell on a change in interest rates';
    x.add('MSFT', -9);
    x.quotes.set('AMD', quote(reg, -4.8));
    x.quotes.set('NVDA', quote(reg, -5.32));
    x.device(AND_TOKEN, 'en', 'America/New_York', ['AMD', 'MU'], { isPro: true });
    x.device(IOS_TOKEN2, 'ja', 'America/New_York', ['NVDA'], { isPro: false });
    const r = await x.run();
    assert.equal(x.calls.length, 1);
    assert.ok(!x.calls[0].includes('MSFT'));
    assert.equal(r.sent?.ok, 3);
    const [ko, en, ja] = x.sender.items;
    assert.equal(ko.title, '⚡ NVDA −5.3% · 장중 외 2종목');
    assert.equal(en.title, '⚡ AMD −4.8% intraday & 1 more');
    assert.equal(ja.title, '⚡ NVDA −5.3% · 取引中');
    assert.equal(ko.body, '✦ ' + sector.ko);
    assert.equal(signalTapPath(ko.data.path), '/app-view/cmd?t=NVDA');
    assert.equal(ko.data.ev, 'move_why');
    assert.equal(signalFunnelSrc(ko.data.src), 'push_sig_why');
    assert.deepEqual(require('../scripts/mkt-funnel.js').SRCS, [...FUNNEL_SRCS]);
    assert.match(readFileSync('scripts/mkt-funnel.js', 'utf8'), /push_sig_why: '신호 푸시 등락 이유'/);
    for (const t of ['NVDA', 'AMD', 'MU'])
        assert.ok(x.store.m.has(SIG_KEYS.sent(devKey(IOS_TOKEN), t, 'move_why', day + ':down')));
});

test('no verified quote, no reason or missing consent means no delivery', async () => {
    const x = setup();
    x.quotes.clear();
    await x.run();
    x.d.readers.moveQuotes = async () => { throw Error(); };
    await x.run();
    delete x.moves.NVDA;
    await x.run();
    assert.equal(x.sender.calls, 0);
    for (const opts of [{ preferences: { signals: false } }, { preferences: { enabled: false } }, { notifPerm: false }]) {
        const y = setup();
        y.device(IOS_TOKEN, 'ko', 'America/New_York', ['NVDA'], opts);
        assert.equal((await y.run()).status, 'no-devices');
        assert.equal(y.calls.length, 0);
    }
});

test('ET and local caps, same direction, failure recovery and other-signal budget', async () => {
    const x = setup();
    const dev = devKey(IOS_TOKEN);
    x.sender.failIds = () => 'fail';
    await x.run();
    x.sender.failIds = null;
    assert.equal((await x.run()).sent?.ok, 1);
    x.add('MU', -4.9);
    const next = await x.run();
    assert.deepEqual(next.plan[0].skipped.map(s => s.why), ['sent', 'why-cap']);
    x.add('NVDA', 6, rise);
    assert.equal((await x.run()).plan[0].chosen.length, 0);
    assert.equal(x.store.m.get(SIG_KEYS.cap(day, dev)), 1);
    const y = setup();
    y.store.m.set(SIG_KEYS.cap(day, dev), 3);
    assert.equal((await y.run()).plan[0].skipped[0].why, 'cap');
    const z = setup(pre, 'Asia/Seoul');
    z.store.m.set(SIG_KEYS.whyLocal(day, dev), 1);
    assert.equal((await z.run()).plan[0].skipped[0].why, 'why-cap');
});

test('earnings wins, why precedes levels, per-run and remaining daily slots apply', () => {
    const w = detectMoveWhy(move('NVDA', reg), quote(reg, -6), reg)!;
    const list = [w, { ...w, event: 'call_wall_break' as const, facts: { kind: 'wall' } },
        { ...w, event: 'earnings_d1' as const, facts: { kind: 'earnings_d1' } }] as typeof w[];
    list.sort(byPriority);
    const pick = (used: number) => chooseForDevice(list, { sent: new Set(), cooled: new Set(), used }).chosen.map(s => s.event);
    assert.deepEqual(pick(0), ['earnings_d1', 'move_why']);
    assert.deepEqual(pick(2), ['earnings_d1']);
});

test('local night blocks delivery, next morning re-reads only closed reasons', async () => {
    for (const tz of ['Asia/Seoul', 'Asia/Tokyo']) {
        const x = setup(reg, tz);
        assert.equal((await x.run()).plan[0].skipped[0].why, 'quiet');
        assert.equal(x.sender.calls, 0);
        x.quotes.set('NVDA', quote(close, -4.65));
        await x.run(close);
        assert.equal(x.sender.calls, 0);
        x.moves.NVDA = move('NVDA', close, -5, loss);
        await x.run(close);
        assert.equal(x.sender.items.length, 1);
        assert.match(x.sender.items[0].title, /간밤 마감/);
        assert.equal(x.sender.items[0].body, '✦ ' + loss.ko);
    }
    for (const tz of ['America/New_York', 'unknown']) {
        const x = setup(pre, tz);
        assert.equal((await x.run()).plan[0].skipped[0].why, 'quiet');
        assert.equal(x.sender.calls, 0);
    }
    const ny = setup(close);
    await ny.run();
    assert.match(ny.sender.items[0].title, / · 마감$/);
});

test('trading windows, DST, early close, cron offsets and briefing exclusion', async () => {
    for (const [time, phase] of [['08:59', null], ['09:00', 'pre'], ['14:30', 'reg'], ['21:00', 'closed']] as const)
        assert.equal(moveSession(utc(time)), phase);
    assert.equal(moveSession(utc('01:00', '2026-12-23')), null);
    // 아침 두 번째 회차 — 미국 저녁 8시 전이어야 보낸다
    assert.equal(moveSession(utc('00:40', '2026-12-23')), 'closed');
    assert.equal(moveSession(utc('18:00', '2026-12-24')), 'closed');
    assert.equal(moveSession(utc('16:20', '2026-12-25')), null);
    assert.equal(moveSession(utc('23:20', '2026-10-13')), 'closed');
    for (const time of ['11:40', '12:20', '12:50', '13:40']) assert.ok(nearMorningPush(utc(time), null));
    const ny = setup(utc('13:50'));
    ny.kv.m.set('push:sent:morning:' + day, new Date(utc('13:30')).toISOString());
    assert.equal((await ny.run()).plan[0].skipped[0].why, 'briefing');
    const morning = setup(utc('22:27'), 'Asia/Seoul');
    await morning.run();
    assert.equal(morning.sender.calls, 0);
    const crons = JSON.parse(readFileSync('vercel.json', 'utf8')).crons.filter((c: { path: string }) => c.path === '/api/cron/signal-alerts?phase=why');
    assert.deepEqual(crons.map((c: { schedule: string }) => c.schedule), ['20 9-11,14-20 * * 1-5', '50 9-10,13-20 * * 1-5', '27 21 * * 1-5', '20 23 * * 1-5', '40 0 * * 2-6']);
});

test('three languages, complete sentences with no advice, predictions, truncation or jargon', () => {
    for (const [at, change, body] of [[pre, -5.3, sector], [reg, 4.6, rise], [close, -6.2, loss]] as const) {
        const s = detectMoveWhy(move('NVDA', at, change, body), quote(at, change), at)!;
        for (const loc of SIG_LOCALES) {
            const c = pushCopyOf(s, loc, 'unused');
            assert.equal(c.body, '✦ ' + body[loc]);
            assert.ok(c.body.length <= (loc === 'en' ? 92 : 62) && c.title.length <= 34);
        }
    }
    assert.equal(fitWhyBody('Chip stocks fell after the House passed a bill tightening AI export controls, and AMD fell with the group.', 'en', -6),
        'Chip stocks fell after the House passed a bill tightening AI export controls.');
    assert.equal(fitWhyBody('하원이 AI 수출 통제를 강화하는 법안을 통과시키면서 반도체주가 하락했고, 마이크론도 업종과 함께 떨어졌습니다.', 'ko', -6),
        '하원이 AI 수출 통제를 강화하는 법안을 통과시키면서 반도체주가 하락했습니다.');
    assert.equal(fitWhyBody('下院がAI輸出規制を強化する法案を可決したため半導体株が下落し、ラムリサーチも業種全体とともに大きく値を下げました。', 'ja', -6),
        '下院がAI輸出規制を強化する法案を可決したため半導体株が下落しました。');
    for (const raw of ['Buy now.', 'Shares will rise.', 'Call wall.', 'Shares plunged.', 'x'.repeat(100) + '.', 'A partial sentence,'])
        assert.equal(fitWhyBody(raw, 'en', -4.5), null);
});

test('readMoves and production quote reader with offline cache, hub and official closes', async () => {
    const saved = new Map<string, unknown>();
    const stub = (name: string, exports: unknown) => {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports } as never;
    };
    const get = async (keys: string[]) => keys.map(k => saved.get(k) ?? null);
    stub('../src/services/redisClient', { mgetFromCache: get, mgetFromCacheStrict: get });
    let calls = 0;
    let hub: unknown = null;
    stub('../src/lib/hubLiveOverlay', { fetchHubLast: async () => { calls++; return hub; } });
    stub('../src/services/intrinioClient', {
        SNAP_LAST_GOOD_PREFIX: 'quote:',
        peekOfficialSessionClose: async (t: string, d: string, prev: string) => {
            assert.deepEqual([d, prev], [day, '2026-12-21']);
            return t === 'AMD' ? { close: 96, prevClose: 100 } : null;
        },
    });
    stub('../src/services/eodSnapshot', { readEodCloses: async () => ({ date: '2026-12-21', rows: new Map([['NVDA', { c: 100 }]]) }) });
    const { readMoveQuotes } = require('../src/services/signalMoveQuotes') as typeof import('../src/services/signalMoveQuotes');
    const { readMoves, MOVE_PUBLIC_SWITCH, moveKey } = require('../src/services/watchlistMovePublic') as typeof import('../src/services/watchlistMovePublic');
    const x = setup(pre, 'Asia/Seoul');
    x.d.readers.moves = readMoves;
    x.d.readers.moveQuotes = readMoveQuotes;
    const doc = (at: number) => {
        const m = move('NVDA', at);
        return { status: 'ai', facts: m, at: m.at, line: { ...m.text, cause: m.cause }, cited: m.sources };
    };
    saved.set(moveKey('NVDA', day), doc(pre));
    saved.set('quote:NVDA', { at: pre, rt: { eod_close_date: '2026-12-21', eod_close_price: 100, last_price: 94, last_time: new Date(pre - 1000).toISOString() } });
    assert.equal((await x.run(pre, true)).signals.length, 0);
    assert.equal(calls, 0);
    saved.set(MOVE_PUBLIC_SWITCH, '1');
    assert.equal((await x.run(pre, true)).plan[0].copy![0].title, '⚡ NVDA −6.0% · 장전');
    assert.equal((await x.run(pre + 6 * 60_000, true)).signals.length, 0);
    saved.set(moveKey('NVDA', day), doc(reg));
    hub = { now: reg, live: true, ticks: { NVDA: { p: 95, trade: reg - 10_000 } } };
    assert.equal((await x.run(reg, true)).signals[0].score, 5);
    hub = { now: reg, live: true, ticks: { NVDA: { p: 95, trade: reg - 100_000 } } };
    assert.equal((await x.run(reg, true)).signals.length, 0);
    assert.equal(calls, 6);   // 못 읽은 두 경우는 한 번씩 더 읽는다
    saved.set(moveKey('NVDA', day), doc(close));
    assert.equal((await x.run(close, true)).signals.length, 0);
    saved.set('quote:NVDA', { at: close, rt: { eod_close_date: day, eod_close_price: 94, last_price: 107 } });
    // 공식 종가가 오기 전(아시아 아침 회차) — 마감 직전 마지막 정규장 체결로 확인하고, 마감 전에 멈춘 값은 쓰지 않는다
    const bell = Date.parse(day + 'T21:00:00Z');
    const lastTrade = (at: number) => saved.set('quote:TSM', { at: close, rt: { eod_close_date: '2026-12-21', eod_close_price: 100, normal_market_hours_last_price: 97, normal_market_hours_last_time: new Date(at).toISOString() } });
    lastTrade(bell - 1000);
    assert.equal((await readMoveQuotes(['TSM'], 'closed', close)).get('TSM')?.change, -3);
    lastTrade(bell - 180_000);
    assert.equal((await readMoveQuotes(['TSM'], 'closed', close)).size, 0);
    const results = await readMoveQuotes(['NVDA', 'AMD'], 'closed', close);
    assert.deepEqual([results.get('NVDA')?.change, results.get('AMD')?.change], [-6, -4]);
    assert.equal((await x.run(close, true)).plan[0].copy![0].title, '⚡ NVDA −6.0% · 간밤 마감');
    assert.equal(calls, 6);   // 못 읽은 두 경우는 한 번씩 더 읽는다
    assert.deepEqual([x.store.writes, x.kv.writes, x.sender.calls], [[], [], 0]);
});

test('a conflicting daily claim releases only this run’s keys, including on a group retry', async () => {
    const x = setup();
    x.add('AMD', -4.1);
    const dev = devKey(IOS_TOKEN);
    const daily = SIG_KEYS.whyDay(day, dev);
    const original = x.store.setNx.bind(x.store);
    x.store.setNx = async (k, v, ttl) => {
        if (k === daily) x.store.m.set(k, 'other');
        return original(k, v, ttl);
    };
    assert.equal((await x.run()).sent?.claimLost, 1);
    assert.equal(x.store.m.get(daily), 'other');
    assert.equal(x.store.m.has(SIG_KEYS.sent(dev, 'NVDA', 'move_why', day + ':down')), false);
    assert.equal(x.sender.calls, 0);
    x.store.setNx = original;
    x.store.m.delete(daily);
    x.sender.failIds = () => 'fail';
    await x.run();
    assert.ok(!x.store.m.has(SIG_KEYS.sent(dev, 'AMD', 'move_why', day + ':down')));
    x.sender.failIds = null;
    assert.equal((await x.run()).sent?.ok, 1);
});

test('late closing push and missing localized sentence suppress delivery', async () => {
    const x = setup(close, 'Asia/Tokyo');
    x.kv.m.set('push:sent:closing:' + day, new Date(close - 30 * 60_000).toISOString());
    assert.equal((await x.run()).plan[0].skipped[0].why, 'briefing');
    x.kv.m.delete('push:sent:closing:' + day);
    x.moves.NVDA.text = { ...sector, ko: '주가가 상승했고, ' + '가'.repeat(70) + '습니다.' };
    assert.equal((await x.run()).plan[0].skipped[0].why, 'copy');
    assert.equal(x.sender.calls, 0);
});
