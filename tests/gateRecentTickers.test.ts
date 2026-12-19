import test from 'node:test';
import assert from 'node:assert/strict';

// ★12/20 관문 «내 종목» 카드 후보 = 관심 종목 + 최근 본 종목(app-recent-tickers), 중복 제거·최대 10
test('myGateTickers: 관심 종목이 없어도 최근 본 종목을 싣는다', () => {
  const mem = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  (globalThis as any).window = globalThis;
  mem.set('app-recent-tickers', JSON.stringify(['mu', 'NVDA', 'bad ticker!', 'MU', 42]));
  const { myGateTickers } = require('../src/lib/app/watchlist');
  const got: string[] = myGateTickers();
  assert.ok(got.includes('MU'));
  assert.ok(got.includes('NVDA'));
  assert.equal(got.filter(t => t === 'MU').length, 1);
  assert.ok(got.every(t => /^[A-Z][A-Z0-9.\-]*$/.test(t)));
  assert.ok(got.length <= 10);
});

test('myGateTickers: 최근 본 종목 값이 깨져도 예외 없이 빈 목록', () => {
  (globalThis as any).localStorage.setItem('app-recent-tickers', '{not json');
  const { myGateTickers } = require('../src/lib/app/watchlist');
  assert.doesNotThrow(() => myGateTickers());
});
