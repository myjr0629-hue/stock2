// 대시보드 — 정규장에 quotes 가 20초 넘게 걸려도 먼저 온 칸이 보이고, 늦은 답이 새 값을 덮지 않는다(12/24 실측 재현).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openScreen } from './helpers/screenHarness';

const file = 'src/app/[locale]/app-view/dash/page.tsx';
const status = { session: 'regular', market: 'open', isHoliday: false, isHolidaySession: false };
const hooks = () => ({
    useLocale: () => 'en', useRouter: () => ({ push() {} }), useMarketStatus: () => ({ status, loading: false }), useGuardian: () => ({ rlsi: null }),
    useRealtimeData: () => ({ prices: new Map(), getPrice: () => null }), useAppWatchlist: () => ({ has: () => false }), useStarLongPress: () => () => ({}),
    useAdUnlockGate: () => ({ copy: {} }), lpRowClass: '',
});
const macro = { factors: { vix: { level: 16.6, chgPct: -4.2 }, nasdaq100: { level: 25000, chgPct: 0.1 }, spx: { level: 7000, chgPct: 0.1 }, rut: { level: 2500, chgPct: 0.1 } } };
const premium = { success: true, institutionalFlow: { notional: 26.4e9, callPct: 67.5, side: 'call', tickers: 366, topTicker: 'NVDA', topNotional: 1e9, date: '2026-12-22' } };
const quote = (price: number, base = 100) => ({ price, changePercent: ((price - base) / base) * 100, previousClose: base, session: 'regular' });
const quotes = (tech: number) => ({ meta: { session: 'regular' }, data: { XLK: quote(tech), SPY: quote(101), QQQ: quote(102) } });
const fast = (url: URL): any => ({
    '/api/market/macro': macro, '/api/market/index-close': { nasdaq: { price: 24000, changePct: 0.1 }, dow: { price: 48000, changePct: 0.1 }, spx: { price: 7000, changePct: 0.1 } },
    '/api/live/premium-metrics': premium, '/api/guardian/briefing': { success: true, briefing: 'Chips lead the tape this morning as yields ease. More.' },
}[url.pathname] ?? {});

test('quotes 가 20초 늦어도 신규 포지션 칸은 1초 안에 보인다', async () => {
    const x = await openScreen(file, hooks(), url => url.pathname === '/api/live/quotes' ? { ms: 20000, body: quotes(101) } : { ms: 300, body: fast(url) });
    try {
        await x.wait(1000);
        assert.match(x.text(), /\$26\.4B/);
        assert.doesNotMatch(x.text(), /\$0\.00|[+-]0\.00%/);
        assert.doesNotMatch(x.text(), /Tech\|/, '섹터는 아직 자리표(숫자 없음)');
        await x.wait(20000);
        assert.match(x.text(), /Tech\|\+1\.00%/, '늦은 답이 오면 채운다');
    } finally { x.close(); }
});

test('옛 회차의 늦은 답이 새 회차 값을 덮지 않는다', async () => {
    const x = await openScreen(file, hooks(), (url, nth) => url.pathname === '/api/live/quotes'
        ? (nth === 1 ? { ms: 40000, body: quotes(101) } : { ms: 1000, body: quotes(104) }) : { ms: 300, body: fast(url) });
    try {
        await x.wait(33000);
        assert.match(x.text(), /Tech\|\+4\.00%/);
        await x.wait(9000);
        assert.match(x.text(), /Tech\|\+4\.00%/);
    } finally { x.close(); }
});

test('시세가 끝내 실패해도 다른 칸은 남고 0 을 그리지 않는다', async () => {
    const x = await openScreen(file, hooks(), url => url.pathname === '/api/live/quotes' ? { ms: 25000, status: 504 } : { ms: 300, body: fast(url) });
    try {
        await x.wait(29000);
        assert.match(x.text(), /\$26\.4B/);
        assert.doesNotMatch(x.text(), /\$0\.00|[+-]0\.00%/);
    } finally { x.close(); }
});
