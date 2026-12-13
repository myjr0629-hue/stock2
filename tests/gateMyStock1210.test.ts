import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMyTickers, selectMyStockCard, myStockWhy } from '../src/lib/app/gateMyStock';
import { gateFunnelDetail } from '../src/lib/app/funnelSchema';

// 2026-12-10 ET 03:00 (화면 판독 시각과 비슷한 장외)
const NOW = Date.parse('2026-12-10T08:00:00Z');
const cell = (p: number, e: string, s: string) => ({ p, e, b: 'eod', s, r: null, f: e });
const pack: any = { v: 1, at: NOW - 600e3, day: '2026-12-10', cells: {
  'MU|2026-12-17': cell(14.1, '2026-12-18', '2026-12-09'),
  'ORCL|2026-12-14': cell(16.9, '2026-12-18', '2026-12-09'),
} };
const rows = [
  { ticker: 'COST', date: '2026-12-10', hour: 'amc' },
  { ticker: 'ORCL', date: '2026-12-14', hour: '' },
  { ticker: 'MU', date: '2026-12-17', hour: 'amc' },
  { ticker: 'NKE', date: '2026-12-15', hour: 'amc' },
  { ticker: 'AAPL', date: '2027-02-04', hour: 'amc' },
];

test('종목 목록 — 형식·중복·최대 10', () => {
  assert.deepEqual(parseMyTickers(' mu,MU,aapl,<x>,BRK.B'), ['MU', 'AAPL', 'BRK.B']);
  assert.equal(parseMyTickers(Array.from({ length: 15 }, (_, i) => `T${i}`).join(',')).length, 10);
  assert.deepEqual(parseMyTickers(null), []);
});

test('내 종목 중 21일 안·변동폭 있는 가까운 발표', () => {
  const c = selectMyStockCard(rows, pack, ['AAPL', 'MU', 'ORCL'], 'ko', NOW)!;
  assert.equal(c.ticker, 'ORCL'); assert.equal(c.kind, 'mine');
  assert.equal(c.why, '실적 12/14(월) · 옵션 시장 예상 변동 ±16.9%');
  assert.equal(selectMyStockCard(rows, pack, ['MU'], 'en', NOW)!.why, 'Earnings Dec 17 (Thu) after close · options price a ±14.1% move');
  assert.equal(selectMyStockCard(rows, pack, ['MU'], 'ja', NOW)!.why, '決算 12/17(木) 引け後 · オプション市場の想定変動 ±14.1%');
});

test('변동폭 없으면 날짜만: 상태 모름 7일·회사 확정 45일(12/13) · 넘음·없는 종목은 null', () => {
  assert.equal(selectMyStockCard(rows, pack, ['NKE'], 'ko', NOW)!.why, '실적 발표 12/15(화) 장 마감 뒤');
  assert.equal(selectMyStockCard(rows, pack, ['NKE'], 'ko', Date.parse('2026-12-01T08:00:00Z')), null, '상태 모름 + 8일 이상 → 카드 없음(옛 규칙)');
  const conf = rows.map((r: any) => r.ticker === 'NKE' ? { ...r, dateStatus: 'confirmed' } : r);
  assert.equal(selectMyStockCard(conf, pack, ['NKE'], 'ko', Date.parse('2026-12-01T08:00:00Z'))!.why, '실적 발표 12/15(화) 장 마감 뒤', '회사 확정 + 14일 → 날짜만 카드');
  assert.equal(selectMyStockCard(conf, pack, ['NKE'], 'ko', Date.parse('2026-10-25T08:00:00Z')), null, '확정이어도 45일 넘으면 없음');
  const est = rows.map((r: any) => r.ticker === 'NKE' ? { ...r, dateStatus: 'est' } : r);
  assert.equal(selectMyStockCard(est, pack, ['NKE'], 'ko', Date.parse('2026-12-12T08:00:00Z')), null, '예정(est)은 변동폭 없으면 날짜만도 안 씀');
  assert.equal(selectMyStockCard([{ ticker: 'NKE', date: '2026-12-32', hour: null, dateStatus: 'confirmed' }], null, ['NKE'], 'ko', Date.parse('2026-12-12T08:00:00Z')), null, '없는 날짜 거름');
  assert.equal(selectMyStockCard(rows, pack, ['AAPL'], 'ko', NOW), null);
  assert.equal(selectMyStockCard(rows, pack, ['TSLA'], 'ko', NOW), null);
  assert.equal(selectMyStockCard(rows, pack, [], 'ko', NOW), null);
});

test('고정 시각을 지난 발표(오늘 장후 COST, 장 마감 뒤)는 쓰지 않는다', () => {
  const afterClose = Date.parse('2026-12-10T21:30:00Z');   // ET 16:30
  assert.equal(selectMyStockCard(rows, pack, ['COST'], 'ko', afterClose), null);
});

test('옛 묶음·만기 지난 값은 impliedForRow 가 거른다 → 날짜만 또는 null', () => {
  const stale: any = { ...pack, cells: { 'MU|2026-12-17': cell(14.1, '2026-12-09', '2026-12-04') } };
  assert.equal(selectMyStockCard(rows, stale, ['MU'], 'ko', NOW)!.why, '실적 발표 12/17(목) 장 마감 뒤', '7일 안이라 날짜만 — 옛 변동폭은 안 씀');
  assert.equal(selectMyStockCard(rows, stale, ['MU'], 'ko', Date.parse('2026-12-09T08:00:00Z')), null, '8일 남음·변동폭 없음·상태 모름 → 카드 없음');
});

test('계측 변형 mine — open·cta·카드 표시 허용', () => {
  assert.deepEqual(gateFunnelDetail('open', 'hard_gate', 'ko', 'mine'), { locale: 'ko', variant: 'mine' });
  assert.deepEqual(gateFunnelDetail('gate_value_shown', 'hard_gate_all', 'en', 'mine'), { locale: 'en', variant: 'mine' });
  assert.equal(gateFunnelDetail('gate_value_shown', 'hard_gate', 'en', 'base'), null);
  assert.equal(gateFunnelDetail('open', 'hard_gate', 'ko', 'other'), null);
});

test('검토 12100829 — 완료·당일 장전/미정 제외 · 가까운 날짜 먼저 · 예정 표기 · 만료', () => {
  const r2 = [
    { ticker: 'NKE', date: '2026-12-11', hour: 'amc' },
    { ticker: 'MU', date: '2026-12-17', hour: 'amc' },
    { ticker: 'GIS', date: '2026-12-10', hour: '', epsActual: 1.1 },
    { ticker: 'FDX', date: '2026-12-10', hour: '' },
    { ticker: 'KMX', date: '2026-12-14', hour: 'amc', dateStatus: 'est' },
  ];
  const c = selectMyStockCard(r2, pack, ['MU', 'NKE'], 'ko', NOW)!;
  assert.equal(c.ticker, 'NKE', '날짜만이어도 더 가까운 발표 먼저');
  assert.equal(selectMyStockCard(r2, pack, ['GIS'], 'ko', NOW), null, '실제 값 있는 완료 발표');
  assert.equal(selectMyStockCard(r2, pack, ['FDX'], 'ko', NOW), null, '오늘·시각 미정');
  assert.equal(selectMyStockCard(r2, pack, ['KMX'], 'ko', NOW), null, '예정 일정은 날짜만 카드로 쓰지 않음');
  const estPack: any = { ...pack, cells: { ...pack.cells, 'KMX|2026-12-14': cell(8.2, '2026-12-18', '2026-12-09') } };
  assert.equal(selectMyStockCard(r2, estPack, ['KMX'], 'ko', NOW)!.why, '실적 12/14(월)(예정) 장 마감 뒤 · 옵션 시장 예상 변동 ±8.2%');
  assert.equal(selectMyStockCard(r2, pack, ['MU'], 'ko', NOW)!.expiresAt, Date.parse('2026-12-17T21:00:00Z'), '장후 발표 = 발표일 16:00 ET 만료');
});

test('검토 12100838 — 고정 시각 없는 날짜(토요일 표기)는 쓰지 않는다', () => {
  assert.equal(selectMyStockCard([{ ticker: 'KMX', date: '2026-12-12', hour: '' }], pack, ['KMX'], 'ko', NOW), null);
});

test('문구 숫자는 소수 한 자리', () => {
  assert.equal(myStockWhy({ date: '2026-12-17', hour: 'bmo' }, 9, 'ko'), '실적 12/17(목) 장 시작 전 · 옵션 시장 예상 변동 ±9.0%');
});
