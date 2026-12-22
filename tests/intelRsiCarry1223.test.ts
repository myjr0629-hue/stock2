import test from 'node:test';
import assert from 'node:assert/strict';
import { carryRsi } from '../src/lib/cache/intelFastCache';

test('이번 계산이 빈 RSI 는 계산일이 유효한 직전 값만 잇고, 계산일을 새로 찍지 않는다', () => {
  const prev = { at: 1, phase: 'x', body: { data: [{ ticker: 'A', rsi: 60 }, { ticker: 'B', rsi: 40 }, { ticker: 'C', rsi: null }, { ticker: 'D', rsi: 55 }] },
    rsiDates: { A: '2026-12-21', B: '2026-12-18', D: '2026-12-22' } };
  const body = { data: [{ ticker: 'A', rsi: null }, { ticker: 'B', rsi: null }, { ticker: 'C', rsi: null }, { ticker: 'D', rsi: 57 }, { ticker: 'E', rsi: null }] as any[] };
  const dates = carryRsi(body, prev, '2026-12-22');
  assert.deepEqual(body.data.map(q => q.rsi), [60, null, null, 57, null]);   // B 는 두 거래일 전 — 잇지 않는다
  assert.deepEqual(dates, { A: '2026-12-21', D: '2026-12-22' });
  const next = { data: [{ ticker: 'A', rsi: null }] as any[] };
  carryRsi(next, { at: 2, phase: 'x', body, rsiDates: dates }, '2026-12-23');
  assert.equal(next.data[0].rsi, null);   // 이어 쓴 값이 하루 더 살아남지 않는다
  assert.deepEqual(carryRsi({ data: [{ ticker: 'A', rsi: null }] }, null, '2026-12-22'), {});
});
