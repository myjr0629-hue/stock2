import test from 'node:test';
import assert from 'node:assert/strict';
import { pickFromSuggestions, localPickHits, mergePickHits } from '../src/lib/app/firstRunValue';
import { myGateTickers, WATCHLIST_STORAGE_KEY, _setWatchlistStoreForTest, createWatchlistStore } from '../src/lib/app/watchlist';
import { signalSyncExtras, tickersFingerprint } from '../src/lib/app/signalSync';
import { HARD_GATE_MARKED_AT_KEY } from '../src/lib/app/hardGateDelay';
import { mergeRegistration } from '../src/lib/push/prefs';
import { newbieDevice } from '../src/lib/push/newbieD1';
import { newbieD2Device } from '../src/lib/push/newbieD2';

test('기본 선택을 처음 누르면 해당 종목을 고르고 직접 고른 뒤에는 토글한다', () => {
  for (const defaults of [['MU'], ['MU', 'TSLA', 'DIS']]) {
    const first = pickFromSuggestions(defaults, 'mu', true);
    assert.deepEqual(first, { picks: ['MU'], change: 'added' });
    assert.deepEqual(pickFromSuggestions(first.picks, 'MU', false).picks, []);
    assert.deepEqual(pickFromSuggestions(defaults, '!', true).picks, defaults);
  }
});

test('기본 3개로 가득 차도 새 종목을 고를 수 있다. 직접 고른 3개는 바꾸지 않는다', () => {
  const defaults = ['NVDA', 'TSLA', 'DIS'];
  assert.deepEqual(pickFromSuggestions(defaults, 'MSFT', true).picks, ['MSFT']);
  assert.deepEqual(pickFromSuggestions(defaults, 'MSFT', false), { picks: defaults, change: 'full' });
});

test('정확한 티커·회사명은 바로 나오며 나중에 온 검색 결과가 맨 위를 바꾸지 않는다', () => {
  for (const q of ['테슬라', ' Tesla ', 'テスラ', 'tsla']) {
    assert.equal(localPickHits(q)[0].symbol, 'TSLA');
    const hits = mergePickHits(localPickHits(q), ['TSL', 'tsla', 'A', 'B', 'C', 'D', 'E'].map(symbol => ({ symbol, name: '' })));
    assert.deepEqual(hits.map(h => h.symbol), ['TSLA', 'TSL', 'A', 'B', 'C', 'D']);
  }
  assert.deepEqual(localPickHits('테슬'), []);
  assert.deepEqual(localPickHits('QQQQQQQQ'), []);
  assert.equal(localPickHits('알파벳').length, 2);
});

test('최근 본 종목은 이 기기에만 남고 관심 종목 뒤에 이어진다', t => {
  const { recordRecentTicker } = require('../src/lib/app/watchlist');
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  _setWatchlistStoreForTest(createWatchlistStore({ storage: () => storage as any }));
  t.after(() => { _setWatchlistStoreForTest(null); if (before) Object.defineProperty(globalThis, 'localStorage', before); else Reflect.deleteProperty(globalThis, 'localStorage'); });
  mem.set('app-recent-tickers', '{"깨짐"');
  assert.deepEqual(recordRecentTicker('mu'), ['MU']);
  assert.deepEqual(recordRecentTicker('TSLA'), ['TSLA', 'MU']);
  assert.deepEqual(recordRecentTicker('MU'), ['MU', 'TSLA']);
  assert.deepEqual(myGateTickers(), ['MU', 'TSLA']);
  assert.equal(mem.get(WATCHLIST_STORAGE_KEY), undefined, '자동으로 담지 않는다');
});
