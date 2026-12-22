import test from 'node:test';
import assert from 'node:assert/strict';
const stub = (path: string, exports: any) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports } as any; };
let row: any = null, reads = 0;
stub('../src/services/redisClient', { mgetFromCacheStrict: async () => { reads++; if (row === 'fail') throw Error('down'); return [row]; } });
stub('../src/services/intrinioClient', { SNAP_LAST_GOOD_PREFIX: 'x:', peekOfficialSessionClose: async () => null });
const { readSessionQuote } = require('../src/services/whyPageService');
const at = (hhmm: string) => Date.parse('2026-12-22T' + hhmm + ':00-05:00');
const saved = (t: number, close = '2026-12-21') => ({ rt: { normal_market_hours_last_price: 135.5, normal_market_hours_last_time: new Date(t).toISOString(),
  last_price: 135.5, last_time: new Date(t).toISOString(), eod_close_price: 141.44, eod_close_date: close } });

test('정규장 중 5분 안 체결값만, 장 밖·늦은 값·다른 날 종가·읽기 실패는 null', async () => {
  row = saved(at('14:38'));
  assert.equal((await readSessionQuote('NVDA', at('14:40'))).price, 135.5);
  assert.equal(await readSessionQuote('NVDA', at('14:44')), null);
  row = saved(at('14:38'), '2026-12-18');
  assert.equal(await readSessionQuote('NVDA', at('14:40')), null);
  row = 'fail';
  assert.equal(await readSessionQuote('NVDA', at('14:40')), null);
  reads = 0;
  for (const t of ['08:00', '16:30']) assert.equal(await readSessionQuote('NVDA', at(t)), null);
  assert.equal(reads, 0);
});
