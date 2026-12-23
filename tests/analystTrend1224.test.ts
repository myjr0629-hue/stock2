// 목표가 추세 — 최근 1개월 목표가가 0건이면 공급사의 평균 0 을 «-100% 하향»으로 읽지 않는다(12/24 AMD·PLTR 실측).
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.FMP_API_KEY ||= 'test';
let rows: unknown[] = [];
const id = require.resolve('../src/lib/fmpClient');
const real = require(id);
require.cache[id]!.exports = { ...real, fmpFetch: async (url: string) => ({ ok: true, status: 200, json: async () => /price-target-summary/.test(url) ? rows : [] }) };
const run = async (row: Record<string, number>) => {
    rows = [row];
    return (await require('../src/services/analystEvents').getAnalystEvents('AMD')).targetTrend;
};

test('1개월 0건 → 방향·비율 없음, 나머지 평균은 유지', async () => {
    const t = await run({ lastMonthCount: 0, lastMonthAvgPriceTarget: 0, lastQuarterAvgPriceTarget: 648.82, lastYearAvgPriceTarget: 547.17 });
    assert.deepEqual([t.lastMonthAvg, t.revisionPct, t.direction, t.lastQuarterAvg, t.lastYearAvg], [null, null, null, 648.82, 547.17]);
});
test('1개월 값이 있으면 예전 계산 그대로', async () => {
    const t = await run({ lastMonthCount: 1, lastMonthAvgPriceTarget: 420, lastQuarterAvgPriceTarget: 376.13, lastYearAvgPriceTarget: 382.24 });
    assert.deepEqual([t.lastMonthAvg, t.revisionPct, t.direction], [420, 9.9, 'RAISING']);
});
