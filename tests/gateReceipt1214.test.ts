import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConfirmedEarnings } from '../src/lib/earningsConfirmed';
import { actualsKey } from '../src/lib/earnings/earningsActuals';
import { receiptActualPctText } from '../src/lib/earnings/calendarScorecardDisplay';
import { gateReceiptCopy } from '../src/lib/app/gateReceiptCopy';
import { gateFunnelDetail } from '../src/lib/app/funnelSchema';
import { readGateValue } from '../src/lib/app/gateValue';
import { NOW, record } from './earningsScorecardFixture';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const reads: string[][] = [];
const cache = new Map<string, unknown>();
stub('../src/services/redisClient', {
  getAuthoritativeCache: async () => ({ ok: true, value: 1 }),
  mgetFromCache: async (keys: string[]) => {
    reads.push(keys);
    return keys.map(key => cache.get(key) ?? null);
  },
});
const { readGateReceipts } = require('../src/services/gateReceipt') as typeof import('../src/services/gateReceipt');
async function readGateReceipt(ticker: string, now: number, schedule: ConfirmedEarnings[]) {
  return (await readGateReceipts(now, schedule))?.(ticker);
}
function event(ticker: string, date: string, actual: number, dateStatus = 'confirmed') {
  const raw = record(ticker, 3, actual, 'fmp', date);
  raw.expected!.expiry = date;
  cache.set(actualsKey(ticker, date), raw);
  return { ticker, date, hour: 'bmo', dateStatus } as ConfirmedEarnings & { dateStatus: string };
}

test('직전 발표 우선 · 여러 주를 MGET 한 번으로 읽고 ATM 기준값과 실제 부호를 유지한다', async () => {
  const mine = event('MU', '2026-09-14', -6.25);
  const other = event('JPM', '2026-10-13', 3);
  const raw = record('MU', 3, -6.25, 'fmp', mine.date);
  raw.expected = { ...raw.expected!, method: 'event-split', straddlePct: 5.1 };
  cache.set(actualsKey('MU', mine.date), raw);
  reads.length = 0;
  assert.deepEqual(await readGateReceipt('mu', NOW, [other, mine]), { ticker: 'MU', date: mine.date, implied: 5.1, actual: -6.25 });
  assert.deepEqual(reads, [[actualsKey('MU', mine.date), actualsKey('JPM', other.date)]]);
  const missing = event('MU', '2026-10-12', 1);
  cache.delete(actualsKey('MU', missing.date));
  assert.equal((await readGateReceipt('MU', NOW, [mine, missing, other]))?.ticker, 'JPM');
});

test('카드 선택 전에 ET 120일 경계까지 모든 확정·발표 완료 일정을 MGET 한 번으로 읽는다', async () => {
  const boundary = event('OLD', '2026-06-22', 6);
  const other = event('OTHER', '2026-09-14', -5);
  const last = event('JPM', '2026-10-13', 4);
  const today = event('NOW', '2026-10-20', 1);
  reads.length = 0;
  const select = await readGateReceipts(NOW, [today, other, last, boundary,
    event('OUT', '2026-06-18', 1), event('EST', last.date, 1, 'est'),
    { ...today, ticker: 'LATER', hour: 'amc' }, event('FUT', '2026-10-21', 1)]);
  assert.deepEqual(reads, [[boundary, other, last, today].map(c => actualsKey(c.ticker, c.date))]);
  assert.equal(select?.('OLD')?.actual, 6);
  assert.equal(select?.('OTHER')?.actual, -5);
  assert.equal(select?.('NONE')?.ticker, 'JPM');
  assert.equal(reads.length, 1);
  assert.equal(await readGateReceipts(NOW, []), undefined);
  assert.equal(reads.length, 1);
});

test('대표는 ET 14일 경계 포함 · 범위 안/밖과 무관하게 가장 최근 발표 1건(선택 편향 금지)', async () => {
  const old = event('OLD', '2026-10-05', 3);
  const near = event('NEAR', '2026-10-06', -2.9);
  const latest = event('NEW', '2026-10-13', 9);
  const newest = event('TIE', '2026-10-14', 2.9);
  assert.equal((await readGateReceipt('X', NOW, [old, latest, near]))?.ticker, 'NEW');
  assert.equal((await readGateReceipt('X', NOW, [old, latest, near, newest]))?.ticker, 'TIE');
  assert.equal(await readGateReceipt('X', NOW, [old]), undefined);
});

test('같은 날짜의 대표는 장후 우선, 같은 장은 발표 ET 시각순, 동률·미공지는 티커순 마지막', async () => {
  const date = '2026-10-13';
  const c = { ...event('C', date, 9), etTime: '08:00' };
  const gs = { ...event('GS', date, 1), etTime: '07:30' };
  const wfc = { ...event('WFC', date, 3), etTime: '07:00', callEtTime: '10:00' };
  const unknown = event('XYZ', date, 2);
  const amc = { ...event('AA', date, 8), hour: 'amc' as const, etTime: '16:10' };
  cache.set(actualsKey('AA', date), record('AA', 3, 8, 'fmp', date, 'amc'));
  const pick = async (...rows: ConfirmedEarnings[]) => (await readGateReceipt('X', NOW, rows))?.ticker;
  assert.equal(await pick(c, gs, wfc), 'C');
  assert.equal(await pick(wfc, gs, c, unknown), 'C');
  assert.equal(await pick(amc, c, wfc), 'AA');
  assert.equal(await pick({ ...gs, etTime: c.etTime }, c), 'GS');
  assert.equal(await pick(unknown, { ...c, etTime: undefined }), 'XYZ');
  assert.equal(await pick({ ...c, etTime: undefined }, unknown), 'XYZ');
});

test('추정·발표 전·반응 미확정·사후 복원·예상 또는 실제 누락 제외, 실제 0은 보존', async () => {
  const rows = [event('EST', '2026-10-13', 3, 'est'), event('FUT', '2026-10-21', 3), event('PEND', '2026-10-20', 3)];
  for (const ticker of ['LATE', 'NOE', 'NOA']) {
    rows.push(event(ticker, '2026-10-13', 3));
    const raw = record(ticker);
    if (ticker === 'LATE') raw.expected!.src = 'eod-chain';
    if (ticker === 'NOE') raw.expected = null;
    if (ticker === 'NOA') raw.actual = null;
    cache.set(actualsKey(ticker, raw.date), raw);
  }
  assert.equal(await readGateReceipt('EST', NOW, rows), undefined);
  assert.equal((await readGateReceipt('EST', NOW, [...rows, event('ZERO', '2026-10-13', 0)]))?.actual, 0);
});

test('세 언어 문구 · 공개 영수증과 같은 실제 등락률, 경계와 0 포함', () => {
  const receipt = { ticker: 'ABC', date: '2026-10-13', implied: 3, actual: -1.15 };
  assert.equal(gateReceiptCopy(receipt, 'ko'), '지난 실적 ABC: 옵션 예상 ±3.0% → 실제 −1.15%');
  assert.equal(gateReceiptCopy({ ...receipt, actual: 3.0001 }, 'en'), 'Last report ABC: priced ±3.0% → moved +3.0001%');
  assert.equal(gateReceiptCopy({ ...receipt, actual: 0 }, 'ja'), '前回決算 ABC: オプション想定 ±3.0% → 実際 0.0%');
  for (const actual of [-3.0001, -2.9999, -0, 0, 2.55, 3, 3.0001, 3.12346]) {
    for (const loc of ['ko', 'en', 'ja'] as const) {
      assert.ok(gateReceiptCopy({ ...receipt, actual }, loc)?.endsWith(receiptActualPctText(actual)));
    }
  }
  assert.equal(gateReceiptCopy({ ...receipt, actual: NaN }, 'ko'), null);
});

test('실제 카드 GET → 앱 · 정상 응답, 결측, 오류 및 종목 1개 제안은 원래 카드 유지', async t => {
  const receipt = { ticker: 'ABC', date: '2026-10-13', implied: 3, actual: -1.15 };
  const base = { locale: 'ko', ticker: 'ABC', why: '본문' };
  let calls = 0;
  stub('../src/services/gateReceipt', { readGateReceipts: async () => {
    if (++calls === 1) return (ticker: string) => ticker === 'ABC' ? receipt : undefined;
    if (calls === 2) return () => ({ ...receipt, actual: null });
    throw Error('cache');
  } });
  stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: {}, off: false }) });
  stub('../src/lib/todayPicks/view', { buildView: () => ({ at: Date.now(), items: [{ ...base, ai: true, kind: 'gamma' }] }) });
  stub('../src/services/earningsCalendarService', {});
  stub('../src/services/earningsImpliedService', {});
  const { GET } = require('../src/app/api/today-picks/route');
  t.mock.method(globalThis, 'fetch', (url: string) => GET(new Request(new URL(url, 'https://local.test'))));
  assert.deepEqual(await readGateValue('ko'), { ...base, receipt });
  assert.deepEqual(await readGateValue('ko'), base);
  assert.deepEqual(await readGateValue('ko'), base);
  assert.deepEqual(await readGateValue('ko', true), base);
  assert.equal(calls, 3);
});

test('rcpt=1은 지정 표면 value·mine의 카드 표시와 버튼만 · 판독 합산과 미조회', async () => {
  for (const rcpt of [1, '1']) for (const stage of ['gate_value_shown', 'cta'] as const) {
    assert.equal(gateFunnelDetail(stage, 'hard_gate_all', 'en', 'mine', rcpt)?.rcpt, 1);
  }
  for (const rcpt of [true, 'true', '01', 2, null]) assert.equal(gateFunnelDetail('cta', 'first_run', 'ko', 'value', rcpt)?.rcpt, undefined);
  assert.equal(gateFunnelDetail('open', 'first_run', 'ja', 'value', 1)?.rcpt, undefined);
  assert.equal(gateFunnelDetail('cta', 'first_run', 'ko', 'base', 1)?.rcpt, undefined);
  assert.equal(gateFunnelDetail('gate_value_shown', 'hard_gate_onestock', 'en', 'mine', 1)?.rcpt, undefined);
  const { gateReceiptRow } = require('../scripts/mkt-funnel.js');
  assert.equal(await gateReceiptRow('fxp', ['day'], (keys: string[]) => keys.map(k => {
    assert.match(k, /^fxp:(gate_value_shown|cta):(hard_gate|hard_gate_all|first_run|day0):(ios|android):day:rcpt:1$/);
    return k.includes(':cta:') ? 1 : 4;
  })), '관문 영수증 줄 보임 → 버튼 | 32 → 8 (25%)');
  assert.match(await gateReceiptRow('fxp', ['day'], (_: string[], miss: { n: number }) => { miss.n++; return []; }), /미조회/);
});
