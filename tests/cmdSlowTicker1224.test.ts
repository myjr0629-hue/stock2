// 종목 화면 — live/ticker 가 20초 넘게 걸려도 다른 자료로 본문을 먼저 그리고, 모르는 가격은 «—» 로 둔다(12/24 실측 재현).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as React from 'react';
import { createRunOrder, LATE, orLate } from '../src/lib/app/runOrder';
import { openScreen } from './helpers/screenHarness';

const file = 'src/app/[locale]/app-view/cmd/page.tsx';
const hooks = () => {
    const none = () => null;
    const list = { tickers: [], has: () => false, toggle() {} };
    return {
        useSearchParams: () => new URLSearchParams('t=AMD'), useParams: () => ({ locale: 'en' }), useRouter: () => ({ push() {} }), useTranslations: () => (k: string) => k,
        useOneStockCommandBlocked: () => false, useAppWatchlist: () => list, recordRecentTicker: () => [], useStarLongPress: () => () => ({}), lpRowClass: '', starToggleAria: () => '',
        useMarketStatus: () => ({ status: { market: 'open', session: 'regular', isHoliday: false } }), useRealtimeData: () => ({ getPrice: none, prices: new Map() }),
        useMacroSnapshot: () => ({ snapshot: null, loading: false }), useSWRConfig: () => ({ cache: new Map() }), useNightQuote: () => ({}),
        SwipeableTabs: ({ children }: any) => React.createElement('div', null, children),
    };
};
const ticker = (sym: string, price: number, base: number) => ({
    ticker: sym, name: `${sym} INC`, session: 'REG', price, prevClose: base, vwap: price,
    display: { price, changePctPct: ((price - base) / base) * 100, changeAbs: price - base },
    prices: { lastTrade: price, prevRegularClose: base, high: price + 5, low: price - 5 },
});
const analyst = { consensus: 'BUY', totalAnalysts: 40, breakdown: { strongBuy: 10, buy: 20, hold: 8, sell: 2, strongSell: 0 }, priceTarget: { targetConsensus: 555.55, targetHigh: 600, targetLow: 400 } };
const others = (url: URL): any => ({ '/api/live/analyst': analyst, '/api/live/fundamentals': { score: 71, grade: 'B' }, '/api/live/earnings': { hasData: false } }[url.pathname] ?? {});
const zeros = /\$0\.00|[+-]?\b0\.00%|\+0%|NVIDIA/;
const answer = (t: (url: URL, nth: number) => any) => (url: URL, nth: number) => url.pathname === '/api/live/ticker' ? t(url, nth) : { ms: 300, body: others(url) };

test('시세가 20초 늦어도 5초 안에 본문이 보이고 가격은 «—», 답이 오면 채운다', async () => {
    const x = await openScreen(file, hooks(), answer(() => ({ ms: 20000, body: ticker('AMD', 476.28, 475.64) })), { ticker: 'AMD' });
    try {
        await x.wait(5000);
        assert.match(x.text(), /Buy 30/); assert.match(x.text(), /\$555\.55/);
        assert.doesNotMatch(x.text(), zeros);
        assert.doesNotMatch(x.text(), /\$476\.28|Could not load/);
        assert.equal(x.calls.filter(c => c.startsWith('/api/command/deep')).length, 0, '가격 없는 재료로 AI 글을 만들지 않는다');
        await x.wait(17000);
        assert.match(x.text(), /\$476\.28/);
        assert.match(x.text(), /\+0\.13%/);
        assert.equal(x.calls.filter(c => c.startsWith('/api/live/ticker?')).length, 1, '기다리는 동안 같은 요청을 쌓지 않는다');
    } finally { x.close(); }
});

test('종목을 바꾼 뒤 온 옛 종목의 시세는 버린다', async () => {
    const x = await openScreen(file, hooks(), answer(url => url.searchParams.get('t') === 'MU'
        ? { ms: 20000, body: ticker('MU', 911.11, 900) } : { ms: 300, body: ticker('TSM', 322.22, 320) }), { ticker: 'MU' });
    try {
        await x.wait(6000);
        await x.show({ ticker: 'TSM' });
        await x.wait(2000);
        assert.match(x.text(), /\$322\.22/);
        await x.wait(15000);
        assert.match(x.text(), /\$322\.22/); assert.doesNotMatch(x.text(), /911\.11/);
    } finally { x.close(); }
});

test('옛 회차의 늦은 시세가 새 회차 가격을 덮지 않는다', async () => {
    const x = await openScreen(file, hooks(), answer((_u, nth) => nth === 1
        ? { ms: 40000, body: ticker('ORCL', 400.4, 399) } : { ms: 1000, body: ticker('ORCL', 480.48, 399) }), { ticker: 'ORCL' });
    try {
        await x.wait(35000);
        assert.match(x.text(), /\$480\.48/);
        await x.wait(8000);
        assert.match(x.text(), /\$480\.48/); assert.doesNotMatch(x.text(), /400\.40/);
    } finally { x.close(); }
});

test('늦게 끝내 실패해도 본문은 남고 0 을 그리지 않는다', async () => {
    const x = await openScreen(file, hooks(), answer(() => ({ ms: 15000, status: 504 })), { ticker: 'CRM' });
    try {
        await x.wait(18000);
        assert.match(x.text(), /Buy 30/);
        assert.doesNotMatch(x.text(), zeros); assert.doesNotMatch(x.text(), /Could not load/);
    } finally { x.close(); }
});

const unified = { structure: { gammaFlipLevel: 470, maxPain: 455, levels: {} }, volatility: {}, related: { topRelated: [] }, rsi14: 51.3 };
const slow = (ms: Record<string, number>, over: Record<string, any> = {}) => (url: URL) => {
    const name = url.pathname.split('/').pop()!;
    const body = over[name] ?? (name === 'ticker' ? { ...ticker(url.searchParams.get('t')!, 476.28, 475.64), vwap: 470.5 } : name === 'unified' ? unified : others(url));
    return { ms: ms[name] ?? 300, body };
};

test('처음 여는 종목: 재무 34초·통합 9초라도 5초 안에 본문과 가격, 온 순서대로 채우고 AI 는 다 온 뒤에만', async () => {
    const x = await openScreen(file, hooks(), slow({ fundamentals: 34000, unified: 9000 }), { ticker: 'QCOM' });
    const ai = () => x.calls.filter(c => c.startsWith('/api/command/deep')).length;
    try {
        await x.wait(5000);
        assert.match(x.text(), /\$476\.28/); assert.match(x.text(), /Buy 30/);
        assert.doesNotMatch(x.text(), zeros); assert.doesNotMatch(x.text(), /Could not load|\|71\|/);
        assert.doesNotMatch(x.text(), /51\.3/);
        await x.wait(5000);
        assert.match(x.text(), /51\.3/); assert.match(x.text(), /\$476\.28/);
        assert.equal(ai(), 0, '재무가 덜 온 재료로 AI 글을 만들지 않는다');
        await x.wait(26000);
        assert.match(x.text(), /\|71\|/); assert.match(x.text(), /\$476\.28/); assert.match(x.text(), /51\.3/);
        assert.ok(ai() > 0);
    } finally { x.close(); }
});

test('이미 그려진 화면의 새로고침은 느린 응답을 기다린다 — 있던 값을 빈칸으로 덮지 않는다', async () => {
    let round = 0;
    const x = await openScreen(file, hooks(), (url) => {
        if (url.pathname === '/api/live/analyst') round++;
        return slow(round > 1 ? { fundamentals: 15000, unified: 15000 } : {})(url);
    }, { ticker: 'AVGO' });
    try {
        await x.wait(2000);
        assert.match(x.text(), /\|71\|/); assert.match(x.text(), /51\.3/);
        await x.wait(34000);
        assert.ok(round > 1);
        assert.match(x.text(), /\|71\|/); assert.match(x.text(), /51\.3/); assert.match(x.text(), /\$476\.28/);
    } finally { x.close(); }
});

test('최근 1개월 목표가가 없으면 추세를 그리지 않는다($0 · -100% 아님)', async () => {
    const trend = (lastMonthAvg: number | null, revisionPct: number) => ({ analyst: { ...analyst, events: { targetTrend: { lastMonthAvg, lastYearAvg: 547.17, revisionPct, direction: revisionPct > 0 ? 'RAISING' : 'LOWERING' } } } });
    for (const [sym, over, shown] of [['PLTR', trend(0, -100), false], ['HD', trend(601.6, 9.9), true]] as const) {
        const x = await openScreen(file, hooks(), slow({}, over), { ticker: sym });
        try { await x.wait(1500); assert.match(x.text(), /Buy 30/); assert.equal(/TARGET TREND/.test(x.text()), shown, sym); } finally { x.close(); }
    }
});

test('회차 표: 새 회차가 그린 칸은 옛 회차가 못 그리고, 칸끼리는 서로 막지 않는다', async () => {
    const order = createRunOrder(), one = order.start(), two = order.start();
    assert.equal(order.take('quotes', two), true);
    assert.equal(order.take('quotes', one), false);
    assert.equal(order.take('news', one), true);
    assert.equal(await orLate(new Promise(() => {}), 5), LATE);
    assert.equal(await orLate(Promise.resolve(7), 50), 7);
});
