import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { moveContext } from '../src/lib/ai/moveContext';
const cache = new Map<string, unknown>();
const file = require.resolve('../src/services/redisClient');
const mget = async (keys: string[]) => keys.map(k => cache.get(k) ?? null);
require.cache[file] = { id: file, filename: file, loaded: true, exports: { mgetFromCache: mget, mgetFromCacheStrict: mget } } as unknown as NodeModule;
const { readMoveContexts, MOVE_PUBLIC_SWITCH, moveKey } = require('../src/services/watchlistMovePublic') as typeof import('../src/services/watchlistMovePublic');

const f = (o: object = {}) => ({ ticker: 'NVDA', date: '2026-12-23', session: 'closed', change: 4.3578, sector: { symbol: 'SMH', change: 1.76 }, market: 0.79, ...o });
test('says only what was measured, in each language', () => {
  assert.deepEqual(moveContext(f(), -4.6), {
    ko: '반도체 업종도 함께 올랐습니다(SMH +1.76%). 전 거래일에는 4.60% 내렸습니다.',
    en: 'Chip stocks rose as well (SMH +1.76%). It fell 4.60% the session before.',
    ja: '半導体株もそろって上昇しました(SMH +1.76%)。前営業日は4.60%下落していました。',
  });
  assert.equal(moveContext(f({ sector: { symbol: 'SMH', change: 0.1 } }), 1)!.ko, '반도체 업종(SMH +0.10%)은 거의 그대로였고, 이 종목이 따로 올랐습니다.');
  assert.equal(moveContext(f({ change: -3, sector: { symbol: 'SMH', change: 1 } }), null)!.en, 'Chip stocks rose (SMH +1.00%), while this stock fell.');
  assert.equal(moveContext(f({ change: 8 }), null)!.ko, '반도체 업종도 올랐지만(SMH +1.76%), 이 종목의 폭이 훨씬 컸습니다.');
  assert.equal(moveContext(f({ session: 'reg' }), null)!.en, 'Chip stocks rose as well (SMH).');
});
test('uses the market when the group is unknown, and stays silent without a comparison', () => {
  assert.equal(moveContext(f({ sector: null, market: 0.1 }), null)!.ko, '시장 전체(SPY +0.10%)는 거의 그대로였고, 이 종목이 따로 올랐습니다.');
  for (const x of [f({ change: 0.9 }), f({ change: NaN }), f({ ticker: 'SOXL' }), f({ sector: null, market: null }), null]) assert.equal(moveContext(x as never, null), null);
});
const now = Date.parse('2026-12-24T03:50:00Z');
const doc = (o: object = {}, facts: object = {}) => ({ at: now - 60_000, status: 'none', facts: f(facts), ...o });
beforeEach(() => { cache.clear(); cache.set(MOVE_PUBLIC_SWITCH, 1); });
test('read only for stocks without a verified reason, in the session it was measured', async () => {
  cache.set(moveKey('NVDA', '2026-12-23'), doc());
  cache.set(moveKey('NVDA', '2026-12-22'), doc({ status: 'ai' }, { date: '2026-12-22', change: -4.6 }));
  const got = (await readMoveContexts(['NVDA', 'AMD'], 'ko', now));
  assert.deepEqual(Object.keys(got), ['NVDA']);
  assert.match(got.NVDA.why, /전 거래일에는 4\.60%/);
  assert.equal(got.NVDA.until, Date.parse('2026-12-24T09:00:00Z'));
  for (const bad of [doc({ status: 'ai' }), doc({ at: now + 1 }), doc({}, { date: '2026-12-22' }), doc({ facts: null })]) {
    cache.set(moveKey('NVDA', '2026-12-23'), bad);
    assert.deepEqual(await readMoveContexts(['NVDA'], 'ko', now), {});
  }
  const open = Date.parse('2026-12-23T16:00:00Z');
  cache.set(moveKey('NVDA', '2026-12-23'), doc({ at: open }, { session: 'reg' }));
  assert.equal(Object.keys(await readMoveContexts(['NVDA'], 'en', open + 44 * 60_000)).length, 1);
  assert.deepEqual(await readMoveContexts(['NVDA'], 'en', open + 46 * 60_000), {});
  cache.delete(MOVE_PUBLIC_SWITCH);
  assert.deepEqual(await readMoveContexts(['NVDA'], 'en', open), {});
});
