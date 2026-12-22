import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGateValue } from '../src/lib/app/gateValue';
import { record } from './earningsScorecardFixture';
import { fromMain } from './helpers/fromMain';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('영수증 MGET 무응답 · main과 같은 시각에 앱 카드 반환(1500ms + 왕복 900ms 포함)', async t => {
  const card = { locale: 'ko', ticker: 'ABC', why: '본문' };
  let elapsed = 0, roundTrip = 0;
  let receiptDelay: number | undefined;
  const starts: string[] = [];
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  stub('../src/lib/earningsConfirmed', { CONFIRMED_EARNINGS: [{ ticker: 'ABC', date: '2026-10-13', hour: 'bmo' }] });
  stub('../src/services/redisClient', {
    getAuthoritativeCache: async () => ({ ok: true, value: 1 }),
    mgetFromCache: async (keys: string[]) => {
      // ★12/22 내 종목 해석(wlai) 읽기도 응답이 없다 — 그래도 카드 도착 시각은 같아야 한다
      if (keys.some(k => k.startsWith('wl-ai:move'))) { starts.push('move'); return new Promise(() => {}); }
      if (keys.some(k => k.startsWith('wlai:'))) { starts.push('insight'); return new Promise(() => {}); }
      starts.push('actuals');
      if (receiptDelay == null) return new Promise(() => {});
      await wait(receiptDelay);
      return [record('ABC')];
    },
  });
  stub('../src/services/todayPicksService', { readPicks: async () => {
    starts.push('picks');
    await wait(elapsed);
    return { doc: {}, off: false };
  } });
  stub('../src/lib/todayPicks/view', { buildView: () => ({ at: Date.now(), items: [{ ...card, ai: true, kind: 'gamma' }] }) });
  stub('../src/services/earningsCalendarService', { readCachedMarketEarningsCalendar: async () => {
    starts.push('calendar'); await wait(50); return null;
  } });
  stub('../src/services/earningsImpliedService', { readImpliedPack: async () => {
    starts.push('pack'); await wait(50); return null;
  } });

  const path = 'src/app/api/today-picks/route.ts';
  const main = fromMain(path, '538bbe9bd').GET; // 수정 전 origin/main 기준을 고정한다.
  const current = require('../src/app/api/today-picks/route').GET;
  let get = main;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const response = await get(new Request(new URL(url, 'https://local.test')));
    await wait(roundTrip);
    return response;
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-10-20T16:00:00Z') });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  async function measure(handler: typeof main) {
    get = handler;
    starts.length = 0;
    const start = Date.now();
    let duration: number | undefined;
    const pending = readGateValue('ko', false, ['ABC']).then(value => { duration = Date.now() - start; return value; });
    await tick(0);
    assert.deepEqual(starts.sort(), handler === main ? ['calendar', 'pack', 'picks'] : ['actuals', 'calendar', 'insight', 'move', 'pack', 'picks']);
    await tick(50);
    await tick(elapsed - 50);
    await tick(roundTrip);
    assert.equal(duration, elapsed + roundTrip, '기존 수신 시각에 이미 앱 카드가 도착해야 한다');
    assert.deepEqual(await pending, card);
    assert.ok(duration != null && duration < 2500);
    return duration;
  }
  for ([elapsed, roundTrip] of [[100, 550], [1500, 550], [1500, 900], [1501, 550], [1850, 550]]) {
    const before = await measure(main);
    const after = await measure(current);
    assert.equal(after, before);
    t.diagnostic(`기존 처리 ${elapsed}ms + 왕복 ${roundTrip}ms | main ${before}ms | 수정 ${after}ms | 증가 ${after - before}ms`);
  }

  await t.test('카드 확정 1ms 전 도착은 포함, 1ms 뒤 도착은 생략', async () => {
    get = current;
    elapsed = 100;
    roundTrip = 10;
    for (receiptDelay of [99, 101]) {
      const pending = readGateValue('ko');
      await tick(0);
      await tick(99);
      await tick(1);
      await tick(1);
      await tick(9);
      assert.deepEqual(await pending, receiptDelay === 99
        ? { ...card, receipt: { ticker: 'ABC', date: '2026-10-13', implied: 3, actual: -2 } }
        : card);
    }
  });
});
