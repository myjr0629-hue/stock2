import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOneStockSession, ONE_STOCK_KEY, oneStockRun, validStockCard } from '../src/lib/app/oneStock';

test('스위치·표식·실행·플랫폼 대상 교집합', () => {
  const run = { at: 1, markedAt: 1, count: 1 };
  const config = { oneStock: true, on: true, delay: 2 };
  for (const os of ['ios', 'android']) {
    assert.equal(oneStockRun(run, config, os), true);
    for (const cfg of [null, { ...config, oneStock: false }, { ...config, on: false }, { ...config, delay: 1 }]) {
      assert.equal(oneStockRun(run, cfg, os), false);
    }
    for (const other of [null, { ...run, count: null }, { ...run, count: 2 }, { ...run, at: 73 * 3600000 }]) {
      assert.equal(oneStockRun(other, config, os), false);
    }
  }
  assert.equal(oneStockRun(run, config, 'web'), false);
});

function setup() {
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); } };
  const events: string[] = [];
  let allowed = true;
  const create = () => createOneStockSession(store, () => allowed, () => {}, (event, src) => events.push(event + '/' + src));
  return { map, store, create, events, suspend() { allowed = false; } };
}
test('A·B·C 선행 노출 뒤 같은 실행의 새 세션에도 C 중복 없음 · 퍼널 행동 동일', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'visible' } });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'document', original); else Reflect.deleteProperty(globalThis, 'document'); });
  const { FUNNEL_SRCS } = require('../src/lib/app/funnelSchema');
  const actions = (moment: string) => FUNNEL_SRCS.filter((src: string) => src.startsWith(`os_ask_${moment}_`)).map((src: string) => src.slice(9));
  assert.deepEqual(actions('c'), actions('a'));
  assert.equal(actions('c').length, 12);
  for (const first of ['a', 'b', 'c'] as const) {
    const { store } = setup();
    const progress = {};
    const create = () => createOneStockSession(store, () => true, () => {}, () => {}, progress, true);
    const session = create();
    if (first === 'a') session.open('AMD');
    assert.equal(session.requestAsk(first), true);
    assert.equal(session.claimAskEvent(first, 'show'), `os_ask_${first}_show`);
    if (first !== 'b') session.dismissAsk();
    assert.equal(create().requestAsk('c'), false);
    assert.equal(create().claimAskEvent(first, 'show'), null);
    assert.equal(create().gated, first === 'b');
  }
});
test('직접 연 종목만 허용 · 잠금 버튼은 첫 종목을 소비하지 않고 다른 종목에서 한 번 관문', () => {
  const f = setup();
  const session = f.create();
  assert.equal(session.lock('NVDA'), false);
  session.open('brk.b');
  session.open('BRK.B');
  assert.deepEqual(f.events, ['onestock_open/self']);
  assert.equal(session.lock('BRK.B'), false);
  assert.equal(session.lock('NVDA'), true);
  assert.equal(session.gated, true);
  session.open('AMD');
  assert.equal(session.ticker, 'BRK.B');
  assert.equal(session.available, false);
  assert.equal(f.create().ticker, 'BRK.B');
});
test('권한·결제·하루 이용으로 대상에서 빠지면 표식·관문·계측 없음', () => {
  const f = setup();
  const session = f.create();
  f.suspend();
  session.showCard();
  session.open('AAPL');
  assert.equal(session.lock('MSFT'), false);
  assert.equal(f.map.size, 0);
  assert.deepEqual(f.events, []);
});
test('저장 거부·쓰기 무시·손상·선점은 실패 안전', () => {
  const f = setup();
  f.map.set(ONE_STOCK_KEY, '{}');
  assert.throws(f.create);
  f.map.clear();
  const session = f.create();
  f.store.setItem = () => {};
  assert.throws(f.create);
  session.open('NVDA');
  assert.equal(session.failed, true);
  assert.equal(session.ticker, null);
  assert.deepEqual(f.events, []);
  f.store.setItem = () => { throw Error(); };
  assert.throws(f.create);
});
test('날짜·예상값·종목 누락은 카드 생략', () => {
  const card = { ticker: 'AMD', date: '2026-12-08', pct: 3.123 };
  assert.ok(validStockCard(card, Date.parse('2026-12-06T18:00:00Z')));
  for (const bad of [null, { ...card, date: '' }, { ...card, ticker: '' }, { ...card, pct: NaN }, { ...card, pct: 0 }]) {
    assert.equal(validStockCard(bad, Date.parse('2026-12-06T18:00:00Z')), false);
  }
});

test('가치 단계 순서·14일 창·발표 전·저장 소수 보존', () => {
  const { firstStockWithImplied } = require('../src/lib/app/firstRunValue');
  const now = Date.parse('2026-12-06T18:00:00Z');
  const rows = ['MSFT','AMD','NVDA','LATE','PAST'].map(ticker => ({
    ticker, date: ticker === 'LATE' ? '2027-01-04' : ticker === 'PAST' ? '2026-12-04' : '2026-12-10', hour:'amc',
    implied: ticker === 'AMD' ? null : { pct: 4.725, expiry: '2026-12-11' },
  }));
  assert.deepEqual(firstStockWithImplied(rows, ['PAST','LATE','AMD','NVDA','MSFT'], now),
    { ticker:'NVDA', date:'2026-12-10', hour:'amc', pct:4.725 });
  assert.equal(firstStockWithImplied(rows, ['AMD','LATE'], now), null);
});

test('cmd 잠금 세 개의 실제 HTML · 무료 표본은 PRO와 동일 · off는 기존 무료 벽과 동일', () => {
  const { createElement: h } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  require.extensions['.css'] = mod => { mod.exports = { revealed: 'revealed', vault: 'vault' }; };
  let pro = false;
  const status = require('../src/hooks/useProStatus');
  const old = status.useProStatus;
  status.useProStatus = () => ({ isPro: pro, offers: [], iapAvailable: false });
  try {
    const { ValueWall } = require('../src/components/app/ValueWall');
    for (const locale of ['ko','en','ja']) for (const unlockScope of ['cmd_ai','cmd_quant','cmd_holdings']) {
      const props = { locale, unlockScope, title: unlockScope };
      const render = (extra = {}) => renderToStaticMarkup(h(ValueWall, { ...props, ...extra }, h('p', null, 'fixture')));
      pro = false;
      const original = render();
      assert.match(original, /class="vault/);
      assert.equal(render({ sampleOpen: false }), original);
      const sample = render({ sampleOpen: true });
      pro = true;
      assert.equal(sample, render());
      assert.match(sample, /class="revealed/);
      assert.doesNotMatch(sample, /<button/);
    }
  } finally { status.useProStatus = old; }
});

test('기존 관문·첫 실행 스위치·카드 GET 분리, 공개 카드 캐시 5분', async t => {
  let enabled = false;
  let reads = 0;
  let switches = 0;
  t.mock.method(Date, 'now', () => Date.parse('2026-12-06T18:00:00Z'));
  const stock = { ticker:'IBM', date:'2026-12-10', hour:'bmo', pct:3.21 };
  function mock(path: string, exports: unknown) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  }
  mock('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    if (key === 'gate:onestock:on') switches++;
    return { ok:true, value:key === 'gate:onestock:on' ? Number(enabled) : key === 'hard-gate:delay' ? 2 : 1 };
  } });
  const weeks: { start: string; end: string }[] = [];
  mock('../src/services/weeklyPreviewStocks', { readWeeklyStocks: async (week: { start: string; end: string }) => { reads++; weeks.push({ start: week.start, end: week.end }); return [{ ...stock, ticker:'AMD', revenueActual:0 }, { ...stock, ticker:'WFC', epsActual:0 }, stock]; } });
  const { GET } = require('../src/app/api/app/hard-gate/route');
  assert.deepEqual(await (await GET()).json(), { ok:true, on:true, delay:2 });
  assert.equal(switches, 0);
  const switchGET = require('../src/app/api/app/one-stock-switch/route').GET;
  for (enabled of [false, true]) {
    const response = await switchGET();
    assert.deepEqual(await response.json(), { ok:true, on:enabled, ask:true });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(switches, 2);
  assert.equal(reads, 0);
  const response = await require('../src/app/api/app/one-stock-card/route').GET();
  assert.deepEqual(await response.json(), stock);
  assert.match(response.headers.get('cache-control'), /s-maxage=300/);
  assert.equal(reads, 1);
  // ★12/14 이번 주 남은 발표부터 다음 주 금요일까지(일요일 ET 12/6 → 12/6~12/11)
  assert.deepEqual(weeks[0], { start: '2026-12-06', end: '2026-12-11' });
  // 월요일(ET 12/14)에도 이번 주가 빠지지 않는다 — 휴장 주(12/21~25)만 보면 후보 0 이었다
  t.mock.method(Date, 'now', () => Date.parse('2026-12-14T15:00:00Z'));
  await require('../src/app/api/app/one-stock-card/route').GET();
  assert.deepEqual(weeks[1], { start: '2026-12-14', end: '2026-12-25' });
  // 오늘 발표 카드는 동결 경계를 넘는 캐시 금지
  t.mock.method(Date, 'now', () => Date.parse('2026-12-10T06:00:00Z'));
  const today = await require('../src/app/api/app/one-stock-card/route').GET();
  assert.equal(today.headers.get('cache-control'), 'no-store');
});

test('실제 EPS·매출과 정확한 ET 발표 경계를 후보 선별·표시 때 확인', () => {
  const { firstStockWithImplied, imminentEarnings, defaultEarningsPicks } = require('../src/lib/app/firstRunValue');
  const date = '2026-12-07';
  const at = Date.parse(date + 'T12:00:00Z');
  const card = { ticker:'WFC', date, hour:'amc', etTime:'07:00', pct:4 };
  const pick = (row: typeof card & {epsActual?:number | null; revenueActual?:number | null}, now: number) =>
    firstStockWithImplied([{...row, implied:{pct:4, expiry:'2026-12-11'}}], ['WFC'], now);
  assert.ok(pick(card, at-1));
  assert.ok(pick({ ...card, epsActual:null, revenueActual:null }, at-1));
  for (const fields of [{ epsActual:0 }, { epsActual:-0.37 }, { epsActual:null, revenueActual:0 }, { revenueActual:400 }]) {
    assert.equal(pick({ ...card, ...fields }, at-1), null);
    assert.equal(validStockCard({ ...card, ...fields }, at-1), false);
  }
  const reported = { ...card, epsActual:null, revenueActual:400, implied:{ pct:4, expiry:'2026-12-11' } };
  const upcoming = { ...reported, ticker:'AMD', revenueActual:null };
  const rows = [reported, upcoming];
  assert.equal(firstStockWithImplied(rows, ['WFC', 'AMD'], at-1)?.ticker, 'AMD');
  assert.deepEqual(imminentEarnings(rows, 'WFC', at-1), imminentEarnings([upcoming], 'AMD', at-1));
  assert.deepEqual(defaultEarningsPicks(rows, at-1, ['WFC', 'AMD']), ['WFC', 'AMD']);
  assert.equal(validStockCard(pick(card, at-1), at), false);
  assert.equal(pick(card, at), null);
  assert.ok(pick({...card, etTime:'16:30'}, Date.parse(date+'T21:15:00Z')));
});

test('회사 공지와 원천 행을 합친 카드의 장전·장후 경계, 원천 시각 우선순위', () => {
  const { applyConfirmedEarnings, CONFIRMED_EARNINGS } = require('../src/lib/earningsConfirmed');
  const { firstStockWithImplied } = require('../src/lib/app/firstRunValue');
  for (const [ticker, date, utc, time] of [
    ['WFC', '2026-10-13', '11:00', '07:00'],
    ['NKE', '2026-12-17', '21:15', '16:15'],
  ]) {
    const confirmed = CONFIRMED_EARNINGS.filter((c: { ticker:string; date:string }) => c.ticker === ticker && c.date === date);
    const at = Date.parse(date + 'T' + utc + ':00Z');
    const implied = { pct:4, expiry:date };
    const source = { ticker, date, hour:'', implied };
    const overlay = (rows: object[]) => applyConfirmedEarnings(rows, date, { confirmed, pending:[] }).rows;
    for (const rows of [overlay([source]), overlay([]).map((r: object) => ({ ...r, implied })),
      overlay([{ ...source, date:new Date(at + 86400000).toISOString().slice(0,10), etTime:'01:00' }])]) {
      const card = firstStockWithImplied(rows, [ticker], at - 1);
      assert.equal(card?.etTime, time);
      assert.equal(validStockCard(card, at), false);
      assert.equal(firstStockWithImplied(rows, [ticker], at), null);
    }
    const vendor = overlay([{ ...source, etTime:'18:00:10' }]);
    assert.equal(firstStockWithImplied(vendor, [ticker], at)?.etTime, '18:00:10');
  }
});

test('초 단위 ET 경계, 잘못된 시각은 기존 장전 기준', () => {
  const { stockReleasePending } = require('../src/lib/app/watchlistInsights');
  const release = { date:'2026-12-07', hour:'bmo' };
  for (const [etTime, boundary] of [
    ['07:00', '12:00:00'], ['07:00:00', '12:00:00'], ['07:00:39', '12:00:39'],
    ['07:00:60', '14:30:00'], ['', '14:30:00'],
  ]) {
    const at = Date.parse(release.date + 'T' + boundary + 'Z');
    assert.equal(stockReleasePending({ ...release, etTime }, at - 1), true);
    assert.equal(stockReleasePending({ ...release, etTime }, at), false);
  }
});
