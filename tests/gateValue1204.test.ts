import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';
import { etDay, gateFunnelDetail } from '../src/lib/app/funnelSchema';
import { readGateValue } from '../src/lib/app/gateValue';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('공개 GET의 관문 분기 · off/실패/오래된 자료/규칙 문구는 빈 카드 · 당일 AI만 세 언어', async t => {
  let flag = async (): Promise<{ ok: boolean; value: unknown }> => ({ ok: true, value: null });
  let reads = 0;
  let failData = false;
  let date = etDay();
  let at = Date.now();
  let ai = true;
  let why = 'stored';
  mock('../src/services/redisClient', { getAuthoritativeCache(key: string) { assert.equal(key, 'gate:value:on'); return flag(); } });
  mock('../src/services/todayPicksService', { readPicks: async () => {
    reads++;
    if (failData) throw Error();
    return { doc: {}, off: false };
  } });
  mock('../src/lib/todayPicks/view', { buildView: (_doc: unknown, locale: string) => ({ etDate: date, at, items: [
    { ai, kind: 'mover', ticker: 'AAA', why },
    { ai, kind: 'gamma', ticker: 'BBB', why: why && why + locale },
  ] }) });
  const { GET } = require('../src/app/api/today-picks/route');
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const request = new Request(new URL(url, 'https://local.test'));
    assert.equal(request.method, 'GET');
    const response = await GET(request);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response;
  });
  for (const value of [undefined, null, false, true, '0', 0, 'yes']) {
    flag = async () => ({ ok: true, value });
    assert.equal(await readGateValue('ko'), null);
  }
  flag = async () => ({ ok: false, value: 1 });
  assert.equal(await readGateValue('ko'), null);
  flag = async () => { throw Error(); };
  assert.equal(await readGateValue('ko'), null);
  flag = () => new Promise(() => {});
  assert.equal(await readGateValue('ko'), null);
  assert.equal(reads, 0);
  for (const value of ['1', 1]) for (const locale of ['ko', 'en', 'ja']) {
    flag = async () => ({ ok: true, value });
    assert.deepEqual(await readGateValue(locale), { locale, ticker: 'BBB', why: 'stored' + locale });
  }
  ai = false;
  assert.equal(await readGateValue('ko'), null);
  ai = true; why = '';
  assert.equal(await readGateValue('ko'), null);
  why = 'stored'; date = '2000-01-01';
  assert.ok(await readGateValue('ko'), '선별 시각이 72시간 안이면 ET 날짜가 달라도(다음 거래일용 선별) 카드');
  at = Date.now() - 73 * 3600_000;
  assert.equal(await readGateValue('ko'), null);
  failData = true;
  assert.equal(await readGateValue('ko'), null);
});

test('게이트 분해값은 지정된 단계·표면·언어·variant 조합만 허용', () => {
  assert.deepEqual(gateFunnelDetail('gate_value_shown', 'first_run', 'ko', 'value'), { locale: 'ko', variant: 'value' });
  assert.equal(gateFunnelDetail('gate_value_shown', 'first_run', 'ko', 'base'), null);
  assert.equal(gateFunnelDetail('cta', 'settings', 'ko', 'value'), null);
  assert.equal(gateFunnelDetail('cta', 'hard_gate', 'fr', 'base'), null);
  assert.equal(gateFunnelDetail('cta', 'hard_gate', 'ko', 'extra'), null);
  assert.equal(gateFunnelDetail('buy_ok', 'first_run', 'ko', 'value'), null);
});

test('실제 비콘 → 서버 → 판독기에 쓰는 일별 키 · 구버전 열림은 실험 분모에서 제외', async t => {
  const server = require('next/server');
  const jobs: Array<() => Promise<void>> = [];
  mock('next/server', { ...server, after: (job: () => Promise<void>) => jobs.push(job) });
  const values = new Map<string, unknown>();
  mock('../src/services/redisClient', {
    getFromCache: async (key: string) => values.get(key),
    setInCache: async (key: string, val: unknown) => values.set(key, val),
  });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { trackFunnel } = require('../src/lib/app/funnelBeacon');
  const calls: string[] = [];
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (url: string) => { calls.push(url); return true; } } });
  Object.assign(globalThis, { window: {} });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  for (const variant of ['value', 'base']) {
    const opts = { src: 'hard_gate', locale: 'ja', variant };
    trackFunnel('open', opts);
    if (variant === 'value') trackFunnel('gate_value_shown', opts);
    trackFunnel('cta', opts);
  }
  trackFunnel('open', { src: 'hard_gate' });
  await new Promise<void>(r => setImmediate(r));
  assert.equal(calls.length, 6);
  trackFunnel('gate_value_shown', { src: 'hard_gate_onestock', locale: 'ko', variant: 'value' });
  trackFunnel('gate_value_shown', { src: 'hard_gate_onestock', locale: 'ko', variant: 'base' });
  await new Promise<void>(r => setImmediate(r));
  assert.equal(calls.length, 7);
  for (const path of calls) {
    const response = await POST(new server.NextRequest(new URL(path, 'https://local.test'), { method: 'POST' }));
    assert.equal(response.status, 204);
    for (const run of jobs.splice(0)) await run();
  }
  const ns = process.env.VERCEL_ENV === 'production' ? 'fx' : 'fxp';
  const key = (stage: string) => `${ns}:${stage}:hard_gate:web:${etDay()}`;
  assert.equal(values.get(`${ns}:gate_value_shown:hard_gate_onestock:web:${etDay()}:gate:ko:value`), 1);
  assert.equal(values.get(key('open')), 3);
  assert.equal(values.get(key('cta')), 2);
  for (const variant of ['value', 'base']) for (const stage of ['open', 'cta']) {
    assert.equal(values.get(key(stage) + ':gate:ja:' + variant), 1);
  }
  assert.equal(values.get(key('gate_value_shown') + ':gate:ja:value'), 1);
  assert.equal(values.has(key('cta') + ':rcpt:1'), false);
  calls.length = 0;
  for (const stage of ['open', 'gate_value_shown', 'cta']) {
    trackFunnel(stage, { src: 'hard_gate', locale: 'ja', variant: 'mine', rcpt: 1 });
  }
  await new Promise<void>(r => setImmediate(r));
  assert.equal(calls.length, 3);
  for (const path of calls) {
    const url = new URL(path, 'https://local.test');
    const stage = url.searchParams.get('st')!;
    assert.equal(url.searchParams.get('rcpt'), stage === 'open' ? null : '1');
    await POST(new server.NextRequest(url, { method: 'POST' }));
    for (const run of jobs.splice(0)) await run();
    assert.equal(values.get(key(stage) + ':gate:ja:mine'), 1);
    assert.equal(values.get(key(stage) + ':rcpt:1'), stage === 'open' ? undefined : 1);
  }
});
