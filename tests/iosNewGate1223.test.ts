import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGateValue } from '../src/lib/app/gateValue';
import { gateFunnelDetail, gateOfferAtOpen } from '../src/lib/app/funnelSchema';
import { commitPicks } from '../src/lib/app/firstRunValue';
import { ONE_STOCK_PICKS_KEY } from '../src/lib/app/oneStock';
import { createWatchlistStore, _setWatchlistStoreForTest, FREE_LIMIT, myGateTickers, WATCHLIST_STORAGE_KEY } from '../src/lib/app/watchlist';

function stub(name: string, exports: object) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('가치 단계 담기 → 재실행 → 현재 관심 목록과 최근 본 종목만 전송', async t => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    _setWatchlistStoreForTest(null);
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const load = () => createWatchlistStore({ storage: () => storage });
  const store = load();
  commitPicks(store, ['MU', 'AMD'], FREE_LIMIT, storage);
  assert.deepEqual(JSON.parse(mem.get(ONE_STOCK_PICKS_KEY)!), ['MU', 'AMD']);
  assert.equal(JSON.parse(mem.get(WATCHLIST_STORAGE_KEY)!).items[0].src, 'onb');
  store.remove('AMD');
  store.add('AAPL', 'cmd', FREE_LIMIT);
  mem.set('app-recent-tickers', JSON.stringify(['mu', 'tsla']));
  _setWatchlistStoreForTest(load());
  assert.deepEqual(myGateTickers(), ['MU', 'AAPL', 'TSLA']);
  let url = '';
  t.mock.method(globalThis, 'fetch', async (s: string) => { url = s; return Response.json({ card: null }); });
  await readGateValue('ko', false, myGateTickers(), undefined, true);
  const params = new URL(url, 'https://local.test').searchParams;
  assert.equal(params.get('t'), 'MU,AAPL,TSLA');
  assert.equal(params.get('preferMine'), '1');
  await readGateValue('ko', false, myGateTickers());
  assert.ok(!url.includes('preferMine'));
});

test('신규 관문은 실적이 없을 때 늦게 도착한 등락 이유·해석·오늘 볼 것의 본인 종목을 먼저 쓴다', async t => {
  let mode = 'move', off = false;
  const delay = () => new Promise<void>(resolve => setTimeout(resolve, 20));
  const hang = () => new Promise<never>(() => {});
  const after = t.mock.fn();
  stub('next/server', { ...require('next/server'), after });
  stub('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: {}, off }) });
  stub('../src/lib/todayPicks/view', { buildView: () => ({ at: Date.now(), items: [
    { ticker: 'NVDA', ai: true, kind: 'gamma', why: 'other' },
    { ticker: 'MU', ai: true, kind: 'whale', why: 'mine', expiresAt: Date.now() + (mode === 'pick' ? 50000 : -1) },
  ] }) });
  stub('../src/services/earningsCalendarService', { readCachedMarketEarningsCalendar: async () => null });
  stub('../src/services/earningsImpliedService', { readImpliedPack: async () => null });
  stub('../src/services/gateReceipt', { readGateReceipts: async () => () => null });
  stub('../src/services/watchlistMovePublic', { readLastClose: async () => mode === 'last' ? { date: '2026-12-22', until: Date.now() + 50000, moves: { MU: { change: -3, text: { ko: '마이크론은 하락했습니다.' } } } } : null, readMoves: async () => {
    if (mode !== 'move') return hang();
    await delay();
    return { MU: { ticker: 'MU', until: Date.now() + 50000, text: { ko: 'MU 등락 이유' } } };
  } });
  stub('../src/services/watchlistAiLineService', {
    readLines: async () => {
      if (mode === 'hang') return hang();
      if (mode === 'empty') { await delay(); return { lines: {}, failed: new Set() }; }
      if (mode !== 'insight') return { off: true };
      await delay();
      return { lines: { MU: { at: Date.now() } }, failed: new Set() };
    },
    entryOf: (s: unknown) => s ? { insight: 'MU 해석' } : null,
  });
  const { GET } = require('../src/app/api/today-picks/route');
  t.mock.method(globalThis, 'fetch', (url: string) => GET(new Request(new URL(url, 'https://local.test'))));
  const get = (own = false) => readGateValue('ko', false, ['MU'], undefined, own);
  assert.equal((await get())?.ticker, 'NVDA');
  assert.equal((await get(true))?.why, '등락 이유');
  mode = 'last';
  assert.equal((await get(true))?.why, '12/22(화) 마이크론은 하락했습니다.', '오늘 이유가 없으면 직전 정규장의 이유');
  mode = 'insight';
  assert.equal((await get(true))?.why, '해석');
  mode = 'pick';
  assert.equal((await get(true))?.why, 'mine');
  mode = 'empty';
  assert.equal((await get(true))?.ticker, 'NVDA', '본인 종목 이야기가 없으면 내용 있는 다른 카드');
  assert.equal(after.mock.callCount(), 0, '추가 대기 때문에 생성 작업을 늘리지 않는다');
  mode = 'hang';
  const start = performance.now();
  const card = await get(true);
  const took = performance.now() - start;
  assert.ok(took >= 450 && took < 900, `한 번만 기다린다: ${took}`);
  assert.equal(card?.ticker, 'NVDA');
  assert.equal((await get())?.ticker, 'NVDA');
  off = true;
  assert.equal(await get(true), null);
});

test('움직인 이유는 온전한 문장만 — 등락 동사 없는 조각은 쓰지 않는다', () => {
  const { fitMoveLine } = require('../src/services/gateMyInsight');
  const long = ' after the House passed the Export Controls Modernization Act that tightens rules on advanced chips';
  assert.equal(fitMoveLine('Chip stocks, including Broadcom, fell' + long + '.', 'en'), null);
  assert.equal(fitMoveLine('Chip stocks fell after the House passed the Export Controls Modernization Act, with chipmakers taking the biggest hit, and KLA fell too.', 'en'),
    null, '마지막 쉼표까지도 길면 쓰지 않는다');
  assert.equal(fitMoveLine('Chip stocks sank after the House passed the Export Controls Modernization Act, and Marvell fell along with them.', 'en'),
    'Chip stocks sank after the House passed the Export Controls Modernization Act');
  assert.equal(fitMoveLine('의회가 수출통제현대화법을 통과시켜 AI 칩 수출 규제가 강화되면서 반도체 종목이 하락했고, 엔비디아도 함께 떨어졌습니다.', 'ko')?.endsWith('떨어졌습니다.'), true);
});
