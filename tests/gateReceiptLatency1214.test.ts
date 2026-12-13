import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGateValue } from '../src/lib/app/gateValue';
import { fromMain } from './helpers/fromMain';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('main 대비 무응답 영수증 추가 대기 ≤150ms · 기존 1850ms + 왕복 550ms에도 앱 카드 유지', async t => {
  const card = { locale: 'ko', ticker: 'ABC', why: '본문' };
  let elapsed = 0, calls = 0;
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  stub('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  stub('../src/services/todayPicksService', { readPicks: async () => {
    await wait(elapsed);
    return { doc: {}, off: false };
  } });
  stub('../src/lib/todayPicks/view', { buildView: () => ({ at: Date.now(), items: [{ ...card, ai: true, kind: 'gamma' }] }) });
  stub('../src/services/earningsCalendarService', {});
  stub('../src/services/earningsImpliedService', {});
  stub('../src/services/gateReceipt', { readGateReceipt: () => { calls++; return new Promise(() => {}); } });

  const path = 'src/app/api/today-picks/route.ts';
  const main = fromMain(path, '538bbe9bd').GET;
  const current = require('../src/app/api/today-picks/route').GET;
  let get = main;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const response = await get(new Request(new URL(url, 'https://local.test')));
    await wait(550);
    return response;
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  async function measure(handler: typeof main) {
    get = handler;
    calls = 0;
    const start = Date.now();
    let duration: number | undefined;
    const pending = readGateValue('ko').then(value => { duration = Date.now() - start; return value; });
    await tick(0);
    await tick(elapsed);
    // 150ms와 550ms 경계를 분리해 영수증과 앱 수신 시각을 각각 검사한다.
    await tick(150);
    await tick(400);
    await tick(150);
    if (duration == null) await tick(2500);
    assert.deepEqual(await pending, card);
    assert.ok(duration != null && duration < 2500);
    return duration;
  }
  for (elapsed of [100, 1500, 1501, 1850]) {
    const before = await measure(main);
    assert.equal(before, elapsed + 550);
    assert.equal(calls, 0);
    const after = await measure(current);
    assert.equal(calls, elapsed <= 1500 ? 1 : 0);
    assert.equal(after - before, elapsed <= 1500 ? 150 : 0);
    t.diagnostic(`기존 처리 ${elapsed}ms + 왕복 550ms | main ${before}ms | 수정 ${after}ms | 증가 ${after - before}ms`);
  }
});
