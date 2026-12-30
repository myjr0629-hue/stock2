import assert from 'node:assert/strict';
import test from 'node:test';
import { warmCalendarOnlyImplied, withStoredEstimates } from '../src/services/earningsCalendarOnlyService';

const row = (ticker: string, date: string, eps: number | null = null, rev: number | null = null) => ({ ticker, date, hour: '', epsEstimate: eps, revenueEstimate: rev, quarter: null, year: null });

test('캘린더 전용 행의 빈 추정치만 저장본에서 잇는다', () => {
  const rows = [row('STZ', '2027-01-06'), row('TRV', '2027-01-21'), row('GM', '2027-01-27'), row('NKE', '2027-01-06'), row('C', '2027-01-14', 2.25, 1)];
  const extra = [rows[0], rows[1], rows[2]];
  const stored = [row('STZ', '2027-01-06', 2.74, 9), row('STZ', '2027-01-08', 1, 1), row('TRV', '2027-01-20', 9.92, 8), row('GM', '2027-04-27', 3, 3), row('NKE', '2027-01-06', 5, 5), row('C', '2027-01-14', 9, 9)];
  const out = withStoredEstimates(rows, extra, stored);
  assert.deepEqual(out.map((x) => [x.ticker, x.date, x.epsEstimate, x.revenueEstimate]), [
    ['STZ', '2027-01-06', 2.74, 9],        // 같은 날짜가 먼저
    ['TRV', '2027-01-21', 9.92, 8],        // 하루 차이 — 날짜는 회사 공지 그대로
    ['GM', '2027-01-27', null, null],      // 다른 분기
    ['NKE', '2027-01-06', null, null],     // 캘린더 전용이 아니다
    ['C', '2027-01-14', 2.25, 1],
  ]);
  assert.equal(rows[0].epsEstimate, null);   // 원본 행은 바꾸지 않는다
  assert.equal(withStoredEstimates(rows, extra, []), rows);
  assert.equal(withStoredEstimates(rows, [], stored), rows);
});

test('남은 시간이 10초보다 짧으면 변동폭 예열을 시작하지 않는다', async () => {
  assert.deepEqual(await warmCalendarOnlyImplied([], Date.now() + 5_000), { skipped: 'deadline' });
});
