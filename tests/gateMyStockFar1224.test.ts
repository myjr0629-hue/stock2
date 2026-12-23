import test from 'node:test';
import assert from 'node:assert/strict';
import { selectMyStockCard, selectMyStockFarCard } from '../src/lib/app/gateMyStock';

const NOW = Date.parse('2026-12-23T21:30:00Z');
const rows = [
  { ticker: 'NVDA', date: '2027-02-24', hour: 'amc', dateStatus: 'est' },
  { ticker: 'MU', date: '2027-03-24', hour: 'amc' },
  { ticker: 'COST', date: '2027-03-04', hour: 'amc', dateStatus: 'confirmed' },
  { ticker: 'AMD', date: '2027-02-02', hour: 'amc', dateStatus: 'confirmed' },
];
const pack = { v: 1 as const, at: NOW, day: '2026-12-23', cells: { 'AMD|2027-02-02': { p: 20.3, e: '2027-02-19', b: 'eod' as const, s: '2026-12-22', r: null, f: '2027-02-19' } } };

test('가까운 실적이 없는 내 종목은 다음 실적일로 — 확정 전이면 예정이라 밝히고 시각은 적지 않는다', () => {
  assert.equal(selectMyStockCard(rows, pack, ['NVDA'], 'ko', NOW), null);
  assert.deepEqual([selectMyStockFarCard(rows, ['NVDA'], 'ko', NOW)!.why, selectMyStockFarCard(rows, ['NVDA'], 'ko', NOW)!.kind], ['실적 발표 2/24(수)(예정)', 'mine']);
  assert.equal(selectMyStockFarCard(rows, ['MU'], 'en', NOW)!.why, 'Earnings Mar 24 (Wed) (est.)');
  assert.equal(selectMyStockFarCard(rows, ['COST'], 'ja', NOW)!.why, '決算発表 3/4(木) 引け後');
  assert.equal(selectMyStockFarCard(rows, ['MU', 'NVDA'], 'ko', NOW)!.ticker, 'NVDA');
});
test('없는 종목·종목 없음·지난 날짜·완료 발표·120일 밖은 카드 없음', () => {
  assert.equal(selectMyStockFarCard(rows, ['QQQ'], 'ko', NOW), null);
  assert.equal(selectMyStockFarCard(rows, [], 'ko', NOW), null);
  for (const bad of [{ date: '2026-12-22' }, { date: '2027-06-01' }, { date: '2027-02-31' }, { epsActual: 1 }])
    assert.equal(selectMyStockFarCard([{ ...rows[0], ...bad }], ['NVDA'], 'ko', NOW), null);
});
test('발표가 먼 변동폭은 언제까지의 값인지 적는다', () => {
  assert.match(selectMyStockCard(rows, pack, ['AMD'], 'ko', NOW)!.why, /2\/19까지 옵션 예상 변동 ±20\.3%$/);
  assert.match(selectMyStockCard(rows, pack, ['AMD'], 'en', NOW)!.why, /options price a ±20\.3% move through Feb 19$/);
  assert.match(selectMyStockCard(rows, pack, ['AMD'], 'ja', NOW)!.why, /2\/19までのオプション想定変動 ±20\.3%$/);
});
