import assert from 'node:assert/strict';
import test from 'node:test';
import { carrySparks, dailyCloses, dailySpark, withToday } from '../src/lib/dailySpark';

const rows = Array.from({ length: 25 }, (_, i) => ({ c: 100 - i }));   // 새것부터: 100, 99, …
const D = dailyCloses(rows, '2026-12-29') as any;

test('종가 20개를 오래된 것부터, 하나라도 비면 싣지 않는다', () => {
    assert.equal(D.closes20.length, 20); assert.equal(D.closes20[0], 81); assert.equal(D.closes20[19], 100);
    assert.deepEqual(dailyCloses([{ c: 1 }, { c: null }], '2026-12-29'), {});
    assert.deepEqual(dailyCloses(rows, null), {}); assert.deepEqual(dailyCloses([], '2026-12-29'), {});
});
test('직전 거래일이면 현재가를 잇고, 같은 날이면 마지막 점만 바꾸고, 오래됐으면 그리지 않는다', () => {
    assert.deepEqual(dailySpark(D, '2026-12-30', 111).slice(-2), [100, 111]);
    assert.equal(dailySpark(D, '2026-12-30', 111).length, 20);
    assert.deepEqual(dailySpark(D, '2026-12-29', 101).slice(-2), [99, 101]);
    assert.deepEqual(dailySpark(D, '2026-12-29', 0).slice(-2), [99, 100]);
    assert.deepEqual(dailySpark(D, '2026-12-31', 111), []);
    assert.deepEqual(dailySpark(D, '2026-12-30', 0), []);
    assert.deepEqual(dailySpark(undefined, '2026-12-30', 5), []);
    // 휴장(1/1) 다음 거래일 1/4 의 직전 거래일은 12/31
    assert.equal(dailySpark({ ...D, closes20Date: '2026-12-31' }, '2027-01-04', 111).at(-1), 111);
});
test('직전 봉투에서 날짜가 이어질 때만 물려받고, 있는 선과 날짜 없는 선은 건드리지 않는다', () => {
    const prev = { body: { data: [{ ticker: 'A', sparkline: [1, 2], sparkDate: '2026-12-30' }, { ticker: 'B', sparkline: [1, 2] }, { ticker: 'C', sparkline: [1, 2], sparkDate: '2026-12-28' }] } };
    const body = { data: [{ ticker: 'A', price: 9 }, { ticker: 'B', price: 9 }, { ticker: 'C', price: 9 }, { ticker: 'D', price: 9, sparkline: [5, 6] }] } as any;
    carrySparks(body, prev, '2026-12-30');
    assert.deepEqual(body.data.map((q: any) => q.sparkline), [[1, 9], undefined, undefined, [5, 6]]);
    assert.equal(body.data[0].sparkDate, '2026-12-30');
    carrySparks(body, null, '2026-12-30');
});
test('분석 저장본의 선은 정규장이고 전일 종가에서 끝날 때만 오늘 값을 잇는다', () => {
    assert.deepEqual(withToday([1, 2], 'REG', 2, 3), [1, 2, 3]);
    assert.deepEqual(withToday([1, 2], 'REG', 1.5, 3), [1, 2]);
    assert.deepEqual(withToday([1, 2], 'POST', 2, 3), [1, 2]);
    assert.deepEqual(withToday([1, 2], 'REG', 2, 0), [1, 2]);
});
