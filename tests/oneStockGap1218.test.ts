import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validStockCard } from '../src/lib/app/oneStock';
import { EARNINGS_IMPLIED_KEY, earningsObservationKey, impliedRowKey } from '../src/lib/earnings/earningsImplied';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const calendarKey = 'test-calendar';
const cache = new Map<string, unknown>();
const reads: string[] = [];
const read = (key: string) => { reads.push(key); return cache.get(key) ?? null; };
stub('../src/services/redisClient', {
  getFromCache: async (key: string) => read(key),
  mgetFromCache: async (keys: string[]) => keys.map(read),
});
stub('../src/services/earningsCalendarService', {
  EARNINGS_CALENDAR_CACHE_KEY: calendarKey, withConfirmedDates: (data: unknown) => data,
});
stub('../src/services/earningsCalendarOnlyService', { calendarOnlyAddition: (rows: unknown[]) => ({ rows }) });
stub('../src/services/structureService', {});
stub('../src/services/eodSnapshot', {});
const { GET } = require('../src/app/api/app/one-stock-card/route');
const { FUNDAMENTALS_SWR_KEY } = require('../src/services/fundamentalsSession');
const { eveRelease } = require('../src/lib/push/earningsEve');

const now = Date.parse('2026-12-18T06:37:00+09:00'); // ET 12/17 16:37
const jpm = { ticker: 'JPM', date: '2027-01-14', hour: 'bmo', etTime: '07:00', pct: 3.2 };
type Row = Omit<typeof jpm, 'pct'> & { pct: number | null; cap?: number; epsActual?: number };
function seed(...events: Row[]) {
  reads.length = 0;
  cache.clear();
  const rows = events.map(({ pct, cap, ...event }) => event);
  cache.set(calendarKey, { ok: true, rows });
  const cells = Object.fromEntries(events.map(({ ticker, date, pct, cap }) => {
    cache.set(FUNDAMENTALS_SWR_KEY(ticker), { data: { marketCap: cap ?? 1 } });
    return [impliedRowKey(ticker, date), { p: pct, e: '2027-01-22', f: '2027-01-22' }];
  }));
  cache.set(EARNINGS_IMPLIED_KEY, { v: 1, at: now - 3600_000, cells });
}

test('12/18 KST 연말 공백 뒤 첫 유효 주만 선택하고 캘린더·묶음은 한 번씩 읽는다', async t => {
  t.mock.method(Date, 'now', () => now);
  seed({ ...jpm, ticker: 'MU', date: '2026-12-17', hour: 'amc', etTime: '16:05' },
    { ...jpm, ticker: 'C' }, { ...jpm, cap: 10 },
    { ...jpm, ticker: 'LATER', date: '2027-01-19', cap: 100 });
  const response = await GET();
  const card = await response.json();
  assert.deepEqual(card, jpm);
  assert.ok(validStockCard(card, now));
  assert.equal(eveRelease(card, now), null);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300, s-maxage=300');
  for (const key of [calendarKey, EARNINGS_IMPLIED_KEY]) assert.equal(reads.filter(k => k === key).length, 1);
  assert.ok(!reads.some(k => k.includes('LATER')));
});

test('ET 기준 35일째 포함, 36일째는 같은 주라도 제외', async t => {
  t.mock.method(Date, 'now', () => now);
  const last = { ...jpm, date: '2027-01-21' };
  const outside = { ...jpm, ticker: 'LATE', date: '2027-01-22', cap: 100 };
  seed(outside);
  assert.equal(await (await GET()).json(), null);
  seed(last, outside);
  assert.deepEqual(await (await GET()).json(), last);
});

test('pct 없는 주를 넘기고 같은 주도 발표 완료·pct 결측을 빼고 선택, 전부 결측이면 null', async t => {
  t.mock.method(Date, 'now', () => now);
  const missing = { ...jpm, pct: null, cap: 10 };
  const next = { ...jpm, ticker: 'WFC' };
  seed({ ...missing, ticker: 'EARLY', date: '2027-01-05' }, missing, { ...jpm, ticker: 'C', epsActual: 0, cap: 50 }, next);
  assert.deepEqual(await (await GET()).json(), next);
  // ★12/18 먼 주는 묶음 값이 없으면 관측 이월값으로 메우지 않는다(관문 12180646) — 관측 조회 자체를 안 함.
  assert.ok(!reads.includes(earningsObservationKey('JPM', jpm.date, true)));
  seed(missing);
  assert.equal(await (await GET()).json(), null);
});

test('가까운 후보가 있으면 먼 주 관측 조회 없이 기존 카드를 반환한다', async t => {
  t.mock.method(Date, 'now', () => now);
  const near = { ...jpm, ticker: 'NEAR', date: '2026-12-22' };
  seed(near, { ...jpm, pct: null });
  assert.deepEqual(await (await GET()).json(), near);
  assert.ok(!reads.includes(earningsObservationKey('JPM', jpm.date, true)));
});

test('먼 주는 48시간 넘은 묶음이면 카드 없음(관문 12180646 ②)', async t => {
  t.mock.method(Date, 'now', () => now);
  seed({ ...jpm, cap: 10 });
  const pack = cache.get(EARNINGS_IMPLIED_KEY) as { at: number };
  pack.at = now - 49 * 3600_000;
  const card = await (await GET()).json();
  assert.equal(card, null);
});
