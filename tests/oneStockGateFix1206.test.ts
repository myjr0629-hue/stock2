import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { createOneStockSession, notifyOneStock, ONE_STOCK_KEY, publishOneStock } from '../src/lib/app/oneStock';
import { createHardGateRuns, hardGateDue } from '../src/lib/app/hardGateDelay';
import { hardGateCohort } from '../src/lib/app/hardGate';

const gateRoute = '../src/app/api/app/hard-gate/route';
const mock = (path: string, exports: object) => {
  if (path === '../src/services/redisClient') delete require.cache[require.resolve('../src/services/gateConfigRead')];
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
require.extensions['.css'] = mod => { mod.exports = {}; };

const gateUrl = '/api/app/hard-gate';
const switchUrl = '/api/app/one-stock-switch';
const switchRoute = '../src/app/api/app/one-stock-switch/route';
const clientFile = 'src/lib/app/hardGate.ts';

test('관문 GET은 두 저장소 장애와 주 저장소의 키 없음을 구분한다', async () => {
  let available = false;
  mock('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: available, value: null }) });
  const { GET } = require(gateRoute);
  for (available of [false, true]) {
    const response = await GET();
    assert.equal(response.status, available ? 200 : 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), available ? { on:false, ok:true, delay:3 } : { on:false, ok:false });
  }
});

test('주 저장소의 키 없음은 정상 꺼짐, 시간 초과·오류는 사본을 쓰지 않고 503', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let primary: 'missing' | 'slow' | 'timeout' | 'error' = 'missing';
  mock('../src/services/redisClient', {
    getAuthoritativeCache: async (key: string) => {
      if (primary === 'timeout') return new Promise(() => {});
      if (primary === 'error') throw Error('offline');
      if (primary === 'slow') return new Promise(r => setTimeout(() => r({ ok:true, value:key === 'hard-gate:delay' ? 1 : 1 }), 1100));
      return { ok:true, value:null };
    },
  });
  for (const file of ['../src/services/gateConfigRead', gateRoute, switchRoute]) delete require.cache[require.resolve(file)];
  const gate = require(gateRoute).GET;
  const stock = require(switchRoute).GET;
  assert.deepEqual(await (await stock()).json(), { on:false, ok:true });
  // 1.1초 정상 응답은 1.5초 기한 안이라 그대로 on(12/7 c4 관문 보류 1)
  primary = 'slow';
  const slow = gate();
  t.mock.timers.tick(1100);
  const slowResponse = await slow;
  assert.equal(slowResponse.status, 200);
  assert.deepEqual(await slowResponse.json(), { on:true, ok:true, delay:1 });
  primary = 'timeout';
  const pending = gate();
  t.mock.timers.tick(1500);
  const response = await pending;
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { on:false, ok:false });
  primary = 'error';
  const failed = await stock();
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { on:false, ok:false });
});

for (const scenario of [
  { name: '1회차 delay=1, 통신 1900ms·스위치 무응답', count: 1, delay: 1, on: true },
  { name: '2회차 delay=2, 관문 도달', count: 2, delay: 2, on: true },
  { name: '2회차 delay=3, 유예', count: 2, delay: 3, on: true },
  { name: '1회차 기존 관문 off', count: 1, delay: 2, on: false },
  { name: '1회차 72시간 도달', count: 1, delay: 2, on: true, aged: true },
]) {
  test(scenario.name + '에서 main과 같은 시각·on·delay, 무료 종목 GET 0회', async t => {
    const start = Date.parse('2026-12-06T01:00:00Z');
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
    const delayModule = '../src/lib/app/hardGateDelay';
    delete require.cache[require.resolve(delayModule)];
    const { hardGateRuns, HARD_GATE_RUNS_KEY, HARD_GATE_MARKED_AT_KEY } = require(delayModule);
    const store = storage();
    if (scenario.count === 2) store.setItem(HARD_GATE_RUNS_KEY, '1');
    if (scenario.aged) store.setItem(HARD_GATE_MARKED_AT_KEY, String(start - 72 * 3600000));
    const run = hardGateRuns.enter(store, false);
    assert.equal(run.count, scenario.count);
    const keys: string[] = [];
    mock('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
      keys.push(key);
      if (key === 'gate:onestock:on') return new Promise(() => {});
      return { ok:true, value:key === 'hard-gate:delay' ? scenario.delay : Number(scenario.on) };
    } });
    delete require.cache[require.resolve(gateRoute)];
    delete require.cache[require.resolve('../' + clientFile)];
    const main = fromMain(clientFile);
    const current = require('../' + clientFile);
    const mainGET = fromMain('src/app/api/app/hard-gate/route.ts').GET;
    const currentGET = require(gateRoute).GET;
    for (const [api, handler] of [[main, mainGET], [current, currentGET]]) {
      keys.length = 0;
      const requests: object[] = [];
      const statuses: number[] = [];
      const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        const req = new Request('http://localhost' + url, init);
        requests.push({ url, method:req.method, headers:[...req.headers], cache:req.cache });
        if (url !== gateUrl) return new Promise(() => {});
        await new Promise(resolve => setTimeout(resolve, 1900));
        const response = await handler();
        statuses.push(response.status);
        return response;
      });
      const began = Date.now();
      let result;
      void api.hardGateConfig().then((config: object) => { result = { config, elapsed:Date.now() - began }; });
      t.mock.timers.tick(1899);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(result, undefined);
      t.mock.timers.tick(1);
      await new Promise<void>(resolve => setImmediate(resolve));
      const config = { on:scenario.on, delay:scenario.delay };
      // 병합 뒤에는 main 도 oneStock 필드를 갖는다 — 관문 값(on·delay)과 시각만 비교하고, oneStock 은 있으면 false.
      const got = result as unknown as { config: { on: boolean; delay: number; oneStock?: boolean }; elapsed: number };
      assert.deepEqual({ on:got.config.on, delay:got.config.delay }, config);
      assert.equal(got.config.oneStock ?? false, false);
      assert.equal(got.elapsed, 1900);
      assert.deepEqual(requests, [{ url:gateUrl, method:'GET', headers:[], cache:'no-store' }]);
      assert.deepEqual(statuses, [200]);
      assert.deepEqual(keys.sort(), ['hard-gate:delay', 'hard-gate:on']);
      fetch.mock.restore();
    }
  });
}

for (const answer of ['on', 'off', 'error', 'storage-timeout', 'http-error', 'network-timeout'] as const) {
  test('delay=2 첫 실행 유예에서 종목 스위치 성공·실패별 요청 수 · ' + answer, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    t.mock.method(performance, 'now', () => Date.now() - 1000);
    const keys: string[] = [];
    mock('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
      keys.push(key);
      if (key === 'hard-gate:delay') return { ok:true, value:2 };
      if (key === 'hard-gate:on') return { ok:true, value:1 };
      if (answer === 'storage-timeout') return new Promise(() => {});
      if (answer === 'error') throw Error('offline');
      return { ok:true, value:Number(answer === 'on') };
    } });
    const delayModule = '../src/lib/app/hardGateDelay';
    for (const file of [delayModule, '../' + clientFile, gateRoute, switchRoute]) delete require.cache[require.resolve(file)];
    const run = require(delayModule).hardGateRuns.enter(storage(), false);
    assert.equal(run.count, 1);
    const gate = require(gateRoute);
    const oneStock = require(switchRoute);
    const urls: string[] = [];
    t.mock.method(globalThis, 'fetch', (url: string) => {
      urls.push(url);
      if (url === gateUrl) return gate.GET();
      if (answer === 'network-timeout') return new Promise(() => {});
      if (answer === 'http-error') return new Response(null, { status:503 });
      return oneStock.GET();
    });
    const { hardGateConfig } = require('../' + clientFile);
    const pending = hardGateConfig();
    assert.equal(hardGateConfig(), pending);
    await new Promise<void>(resolve => setImmediate(resolve));
    for (const ms of [1500, 500, 1500, 1500]) {
      t.mock.timers.tick(ms);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    const success = answer === 'on' || answer === 'off';
    assert.deepEqual(await pending, {
      on: true, delay: 2, oneStock: answer === 'on', oneStockRead: success ? answer : 'fail',
    });
    const switches = success ? [switchUrl] : [switchUrl, switchUrl];
    assert.deepEqual(urls, [gateUrl, ...switches]);
    const reachedStore = answer !== 'http-error' && answer !== 'network-timeout';
    assert.deepEqual(keys, ['hard-gate:on', 'hard-gate:delay', ...(reachedStore ? switches.map(() => 'gate:onestock:on') : [])]);
  });
}

function configHarness(t: import('node:test').TestContext) {
  const localStorage = storage();
  Object.assign(globalThis, { window: { localStorage } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const start = Date.UTC(2026, 11, 7);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  t.mock.method(performance, 'now', () => Date.now() - start);
  const requests: string[] = [];
  const events: string[] = [];
  t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', (stage: string, { src }: { src: string }) => {
    assert.equal(stage, 'fr_judge');
    events.push(src);
  });
  let respond = async (url: string) => Response.json(url === gateUrl ? { on: true, delay: 2 } : { on: true });
  t.mock.method(globalThis, 'fetch', (url: string) => { requests.push(url); return respond(url); });
  return {
    events, requests, start,
    setResponse(fn: typeof respond) { respond = fn; },
    startRun(count = 1): Promise<Awaited<ReturnType<typeof import('../src/lib/app/hardGate').hardGateConfig>>> {
      requests.length = events.length = 0;
      for (const file of ['../src/lib/app/hardGateDelay', '../' + clientFile]) delete require.cache[require.resolve(file)];
      const runs = require('../src/lib/app/hardGateDelay');
      const runStore = storage();
      if (count > 1) runStore.setItem(runs.HARD_GATE_RUNS_KEY, String(count - 1));
      runs.hardGateRuns.enter(runStore, false);
      const { hardGateConfig } = require('../' + clientFile);
      const pending = hardGateConfig();
      assert.equal(hardGateConfig(), pending);
      return pending;
    },
  };
}

test('첫 본문 수신 시간 초과 뒤 1회 재시도 성공, 설정·회차 비콘 공유', async t => {
  const h = configHarness(t);
  h.setResponse(async () => h.requests.length === 1 ? new Response(new ReadableStream()) : Response.json({ on: true, delay: 2 }));
  const result = h.startRun(2);
  await new Promise<void>(resolve => setImmediate(resolve));
  t.mock.timers.tick(2000);
  assert.deepEqual(await result, { on: true, delay: 2, oneStock: false, oneStockRead: 'none' });
  assert.deepEqual(h.requests, [gateUrl, gateUrl]);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_retry_ok']);
});

test('두 GET의 전체 예산 5초, 두 번 실패 후 마지막 성공값 사용, 24시간 만료', async t => {
  const h = configHarness(t);
  const saved = await h.startRun();
  assert.equal(saved.oneStock, true);
  assert.deepEqual(h.events, []);
  h.setResponse(() => new Promise(() => {}));
  const pending = h.startRun();
  t.mock.timers.tick(2000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(h.requests, [gateUrl, gateUrl]);
  t.mock.timers.tick(3000);
  assert.deepEqual(await pending, saved);
  assert.equal(Date.now() - h.start, 5000);
  assert.deepEqual(h.requests, [gateUrl, gateUrl]);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_cached']);

  h.setResponse(async () => Response.json({ broken: true }));
  t.mock.timers.setTime(h.start + 24 * 3600_000 - 1);
  assert.deepEqual(await h.startRun(), saved);
  assert.deepEqual(h.requests, [gateUrl, gateUrl, switchUrl, switchUrl]);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_cached']);
  t.mock.timers.tick(1);
  assert.deepEqual(await h.startRun(), { on: false, readFailed:true, delay: 3, oneStock: false, oneStockRead: 'none' });
  assert.deepEqual(h.events, ['hg_cfg_fail']);
});

test('명시적인 관문·종목 off가 각각 저장 on을 대체하고 다음 오프라인 회차에도 유지된다', async t => {
  const h = configHarness(t);
  assert.equal((await h.startRun()).oneStock, true);
  h.setResponse(async url => Response.json(url === gateUrl ? { on: true, delay: 2 } : { on: false }));
  const stockOff = await h.startRun();
  assert.equal(stockOff.on, true);
  assert.equal(stockOff.oneStockRead, 'off');
  assert.deepEqual(h.events, []);
  h.setResponse(async () => new Response(null, { status: 503 }));
  assert.deepEqual(await h.startRun(), stockOff);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_cached']);
  h.setResponse(async () => Response.json({ on: false, delay: 1 }));
  const gateOff = await h.startRun();
  assert.equal(gateOff.on, false);
  assert.deepEqual(h.requests, [gateUrl]);
  assert.deepEqual(h.events, []);
  h.setResponse(async () => { throw Error('offline'); });
  assert.deepEqual(await h.startRun(), { ...gateOff, readFailed:true });
  assert.deepEqual(h.requests, [gateUrl, gateUrl]);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_cached']);
});

test('delay만 실패하면 503·재시도 뒤 원래 delay=5를 유지하고 다음 회차의 저장 시각도 연장하지 않는다', async t => {
  const h = configHarness(t);
  let failDelay = false;
  let off = false;
  mock('../src/services/redisClient', {
    getAuthoritativeCache: async (key: string) => key === 'hard-gate:delay'
      ? { ok:!failDelay, value:failDelay ? null : 5 }
      : { ok:true, value:off ? 0 : 1 },
  });
  delete require.cache[require.resolve(gateRoute)];
  const gateGET = require(gateRoute).GET;
  const statuses: number[] = [];
  h.setResponse(async () => {
    const response = await gateGET();
    statuses.push(response.status);
    return response;
  });
  const key = 'signumhq.app.hardGate.config.v1.hard-gate';
  assert.equal((await h.startRun(2)).delay, 5);
  const saved = window.localStorage.getItem(key);
  failDelay = true;
  for (const count of [3, 4]) {
    t.mock.timers.tick(1000);
    const config = await h.startRun(count);
    assert.equal(config.on, true);
    assert.equal(hardGateDue({ count, at:0, markedAt:0 }, config.delay), 'pass');
    assert.equal(config.delay, 5);
    assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_cached']);
    assert.equal(window.localStorage.getItem(key), saved);
  }
  assert.deepEqual(statuses, [200, 503, 503, 503, 503]);
  off = true;
  assert.equal((await h.startRun(4)).on, false);
  assert.deepEqual(h.events, []);
  assert.equal(JSON.parse(window.localStorage.getItem(key)!).delay, undefined);
});

test('HTTP 200의 ok:false도 두 스위치에서 실패로 처리하고 재시도·저장값·명시 off 순서를 지킨다', async t => {
  const h = configHarness(t);
  assert.equal((await h.startRun()).oneStock, true);
  h.setResponse(async url => {
    if (url === gateUrl && h.requests.length === 2) return Response.json({ ok:true, on:true, delay:2 });
    return Response.json({ ok:false, on:false });
  });
  assert.equal((await h.startRun()).oneStock, true);
  assert.deepEqual(h.requests, [gateUrl, gateUrl, switchUrl, switchUrl]);
  assert.deepEqual(h.events, ['hg_cfg_fail', 'hg_cfg_retry_ok', 'hg_cfg_cached']);
  h.setResponse(async () => Response.json({ ok:true, on:false, delay:1 }));
  assert.equal((await h.startRun()).on, false);
  assert.deepEqual(h.requests, [gateUrl]);
});

function storage() {
  return Object.create({
    getItem(this: Record<string,string>, key: string) { return this[key] ?? null; },
    setItem(this: Record<string,string>, key: string, value: string) { this[key] = value; },
    removeItem(this: Record<string,string>, key: string) { delete this[key]; },
    clear(this: Record<string,string>) { for (const k of Object.keys(this)) delete this[k]; },
  }) as Storage;
}

function mount(t: import('node:test').TestContext) {
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.dispatchEvent = target.dispatchEvent.bind(target);
  doc.querySelector = () => null;
  doc.visibilityState = 'visible';
  const element = Object.getPrototypeOf(doc.documentElement);
  element.addEventListener = () => {}; element.removeEventListener = () => {};
  element.style = { setProperty() {} }; element.dataset = {}; element.focus = () => {};
  const localStorage = storage();
  const sessionStorage = storage();
  const win = { document: doc, localStorage, sessionStorage, HTMLIFrameElement: class {},
    location: { reload() {}, hostname: 'app.test', pathname: '/ko/app-view/cmd', search: '' },
    addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, localStorage, sessionStorage, HTMLElement: element.constructor, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  const events: string[] = [];
  const sources: string[] = [];
  const session = createOneStockSession(localStorage, () => true, notifyOneStock, (stage, source) => { events.push(stage); sources.push(source); });
  publishOneStock(session);
  t.after(async () => {
    await act(async () => root.unmount());
    publishOneStock(null);
    for (const k of ['window','document','localStorage','sessionStorage','HTMLElement','IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis,k);
  });
  return { root, container, session, events, sources, localStorage };
}

let ticker = 'AMD';
mock('../src/i18n/routing', { Link: 'a', usePathname: () => '/app-view/cmd' });
mock('next/navigation', { useRouter: () => ({}), useParams: () => ({ locale: 'ko' }), useSearchParams: () => new URLSearchParams({ t: ticker }) });
mock('next-intl', { useTranslations: () => (key: string) => key, useLocale: () => 'ko' });
mock('../src/hooks/useFlowData', { useIvPercentile: () => null });
mock('../src/hooks/useMarketStatus', { useMarketStatus: () => ({ status: { market: 'closed' } }) });
mock('../src/hooks/useMacroSnapshot', { useMacroSnapshot: () => ({ loading: false }) });
mock('../src/hooks/useLivePrice', { useLivePrice: () => null });
mock('../src/providers/WebSocketProvider', { useRealtimeData: () => ({ getPrice: () => null }) });
mock('../src/hooks/useRegularRelatedRefresh', { useRegularRelatedRefresh() {} });
mock('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
mock('../src/lib/app/funnelBeacon', { trackFunnel() {} });

test('실제 cmd 로딩·오류 화면은 무료 표식 0, 다음 종목의 첫 성공이 표식을 얻는다', async t => {
  const { root, container, localStorage, events } = mount(t);
  const Cmd = require('../src/app/[locale]/app-view/cmd/page').default;
  ticker = 'AMD';
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    await wait;
    return Response.json(url.startsWith('/api/live/ticker?t=MSFT') ? { ticker, price: 100, session: 'REG' } : {});
  });
  await act(async () => root.render(h(Cmd)));
  assert.match(container.toString(), /Loading/);
  assert.equal(localStorage.getItem(ONE_STOCK_KEY), null);
  await act(async () => release());
  assert.match(container.toString(), /다시 시도/);
  assert.equal(localStorage.getItem(ONE_STOCK_KEY), null);
  assert.deepEqual(events, []);
  ticker = 'MSFT';
  await act(async () => root.render(h(Cmd)));
  assert.match(container.toString(), /무료 PRO 분석 1회/);
  assert.equal(JSON.parse(localStorage.getItem(ONE_STOCK_KEY)!).ticker, 'MSFT');
  assert.deepEqual(events, ['onestock_open']);
});

test('실제 cmd의 관문 아래 즉시·30초 요청 0, 관문 종료 때 재개', async t => {
  const { root, session } = mount(t);
  ticker = 'NVDA';
  session.open('MSFT');
  const Cmd = require('../src/app/[locale]/app-view/cmd/page').default;
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string) => { urls.push(url); return new Promise(() => {}); });
  t.mock.timers.enable({ apis: ['setInterval'] });
  await act(async () => root.render(h(Cmd)));
  assert.equal(session.gated, true);
  assert.deepEqual(urls, []);
  await act(async () => t.mock.timers.tick(30000));
  assert.deepEqual(urls, []);
  await act(async () => publishOneStock(null));
  const main = () => urls.filter(url => /^\/api\/(?:live\/(?:ticker\?|analyst\?|fundamentals\?|earnings\?)|command\/unified\?)/.test(url)).length;
  assert.equal(main(), 5);
  await act(async () => t.mock.timers.tick(30000));
  assert.equal(main(), 10);
});

test('숨김 중 첫 시세는 복귀까지 표식·이벤트 0', async t => {
  const { root, events, session, localStorage } = mount(t);
  const Cmd = require('../src/app/[locale]/app-view/cmd/page').default;
  ticker = 'WFC';
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    await pending;
    return Response.json(url.startsWith('/api/live/ticker?') ? { ticker, price: 100 } : {});
  });
  await act(async () => root.render(h(Cmd)));
  const visibility = async (state: string) => act(async () => {
    (document as any).visibilityState = state;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await visibility('hidden');
  await act(async () => release());
  assert.equal(localStorage.getItem(ONE_STOCK_KEY), null);
  assert.deepEqual(events, []);
  await visibility('visible');
  await visibility('visible');
  assert.equal(session.ticker, ticker);
  assert.deepEqual(events, ['onestock_open']);
});

for (const reason of ['오류', '이탈', '오류 후 재시도']) test('카드 상세 ' + reason + ' 뒤 직접 열면 self', async t => {
  const { root, session, sources, container } = mount(t);
  const Cmd = require('../src/app/[locale]/app-view/cmd/page').default;
  ticker = reason === '이탈' ? 'ADBE' : reason === '오류' ? 'ORCL' : 'AVGO';
  let success = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (reason === '이탈' && !success) return new Promise(() => {});
    return Response.json(success && url.startsWith('/api/live/ticker?') ? { ticker, price: 100 } : {});
  });
  session.fromCard(ticker);
  await act(async () => root.render(h(Cmd)));
  if (reason !== '이탈') assert.match(container.toString(), /다시 시도/);
  success = true;
  if (reason === '오류 후 재시도') {
    const retry = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(el => el.textContent === '다시 시도')!;
    const props = Object.keys(retry).find(key => key.startsWith('__reactProps$'))!;
    await act(async () => (retry as any)[props].onClick());
  } else {
    await act(async () => root.render(null));
    await act(async () => root.render(h(Cmd)));
  }
  assert.deepEqual(sources, ['self']);
});

test('대시보드 복귀 10분 뒤 실제 캘린더를 다시 읽고 결측 카드를 숨김', async t => {
  const { root, container } = mount(t);
  let now = Date.parse('2026-12-07T11:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const picks = ['AMD'];
  t.mock.method(require('../src/lib/app/watchlist'), 'getWatchlistStore', () => ({ getSnapshot: () => [{src:'onb', t:'AMD'}] }));
  t.mock.method(require('../src/hooks/useLiveQuotes'), 'useLiveQuotes', () => ({ quotes:{}, settled: () => false }));
  const wl = require('../src/components/app/watchlist/useWatchlistData');
  t.mock.method(wl, 'useWlNow', () => 0);
  t.mock.method(wl, 'fetchLevels', async (asked: string[]) => ({ asked, data:{} }));
  let reads = 0;
  let implied: object | null = { pct:4, expiry:'2026-12-11' };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url !== '/api/market/earnings-calendar') return Response.json(null);
    reads++;
    return Response.json({ rows:[{ ticker:'AMD', date:'2026-12-08', implied }] });
  });
  const { useValueData } = require('../src/components/app/firstRunValueData');
  function Onboarding() { useValueData(picks, 'ko', true); return null; }
  await act(async () => root.render(h(Onboarding)));
  const Card = require('../src/components/app/OneStockCard').OneStockCard;
  await act(async () => root.render(h(Card, {locale:'ko'})));
  assert.match(container.toString(), /4\.0%/);
  assert.equal(reads, 1);
  now += 10 * 60000;
  implied = null;
  await act(async () => { document.dispatchEvent(new Event('app:resume')); });
  assert.equal(reads, 2);
  assert.doesNotMatch(container.toString(), /AMD/);
});

test('캘린더 503 뒤 주간 카드를 표시하고 발표 시각에 추가 입력 없이 지운다', async t => {
  const { root, container, events } = mount(t);
  const at = Date.parse('2026-12-09T12:00:07Z');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: at - 500 });
  t.mock.method(require('../src/lib/app/watchlist'), 'getWatchlistStore', () => ({
    getSnapshot: () => [{ src: 'onb', t: 'AMD' }],
  }));
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    if (url === '/api/market/earnings-calendar') return new Response(null, { status: 503 });
    return Response.json({ ticker: 'MSFT', date: '2026-12-09', etTime: '07:00:07', pct: 4 });
  });
  const { OneStockCard } = require('../src/components/app/OneStockCard');
  await act(async () => root.render(h(OneStockCard, { locale: 'ko' })));
  assert.match(container.toString(), /MSFT/);
  await act(async () => t.mock.timers.tick(499));
  assert.match(container.toString(), /MSFT/);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(container.textContent, '');
  assert.deepEqual(urls, ['/api/market/earnings-calendar', '/api/app/one-stock-card']);
  assert.deepEqual(events, ['onestock_card_shown']);
});

test('발표 직전 그린 카드의 탭은 누른 시각으로 만료를 판정한다', async t => {
  const { root, container, session } = mount(t);
  const at = Date.parse('2026-12-07T12:00:00Z');
  let now = at - 500;
  t.mock.method(Date, 'now', () => now);
  const card = { ticker:'AMD', date:'2026-12-07', hour:'bmo', etTime:'07:00:00', pct:4 };
  t.mock.method(require('../src/lib/app/watchlist'), 'getWatchlistStore', () => ({ getSnapshot: () => [] }));
  t.mock.method(globalThis, 'fetch', async () => Response.json(card));
  const push = t.mock.fn();
  t.mock.method(require('next/navigation'), 'useRouter', () => ({ push }));
  const Card = require('../src/components/app/OneStockCard').OneStockCard;
  for (const expired of [false, true]) {
    await act(async () => root.render(h(Card, {locale:'ko'})));
    const button = container.getElementsByTagName('button')[0];
    const props = Object.keys(button).find(key => key.startsWith('__reactProps$'))!;
    if (expired) now += 1000;
    await act(async () => button[props].onClick());
    assert.equal(push.mock.callCount(), 1);
    assert.equal(session.takeCardTarget('AMD'), !expired);
    if (expired) assert.equal(container.textContent, '');
    await act(async () => root.render(null));
  }
});

test('동일 시각에 담은 뒤 관심목록을 뒤집어도 카드 첫 후보는 AMD', async t => {
  const { root, container, localStorage } = mount(t);
  const watch = require('../src/lib/app/watchlist');
  const wl = watch.createWatchlistStore({ storage: () => localStorage, now: () => 1 });
  const { commitPicks } = require('../src/lib/app/firstRunValue');
  commitPicks(wl, ['AMD', 'MSFT'], 5, localStorage);
  wl.move(1, 0);
  t.mock.method(watch, 'getWatchlistStore', () => wl);
  t.mock.method(Date, 'now', () => Date.parse('2026-12-06T11:00:00Z'));
  t.mock.method(require('../src/components/app/firstRunValueData'), 'savedOneStockPick', async (picks: string[]) =>
    ({ ticker:picks[0], date:'2026-12-09', pct:4 }));
  const Card = require('../src/components/app/OneStockCard').OneStockCard;
  await act(async () => root.render(h(Card, {locale:'ko'})));
  assert.match(container.toString(), /AMD/);
});

test('대시보드 복귀 때 장전 실적 경계와 예상값 재검사', async t => {
  const { root, container } = mount(t);
  const Card = require('../src/components/app/OneStockCard').OneStockCard;
  const watch = require('../src/lib/app/watchlist');
  t.mock.method(watch, 'getWatchlistStore', () => ({ getSnapshot: () => [{ src:'onb', t:'AMD' }] }));
  let pct = 2;
  let now = Date.parse('2026-12-07T14:29:00Z');
  t.mock.method(Date, 'now', () => now);
  const { firstStockWithImplied } = require('../src/lib/app/firstRunValue');
  mock('../src/components/app/firstRunValueData', { savedOneStockPick: async (picks: string[]) => firstStockWithImplied([
    { ticker:'AMD', date:'2026-12-07', hour:'bmo', implied:{ pct, expiry:'2026-12-11' } },
  ], picks, now) });
  t.mock.method(globalThis, 'fetch', async () => Response.json(null));
  const draw = () => act(async () => root.render(h(Card, { locale:'ko' })));
  await draw();
  assert.match(container.toString(), /AMD/);
  for (const invalid of ['실적 지남', '예상값 무효']) {
    await act(async () => root.render(null));
    if (invalid === '실적 지남') now += 2 * 60000;
    else { now -= 2 * 60000; pct = 0; }
    await draw();
    assert.doesNotMatch(container.toString(), /AMD/, invalid);
  }
});

function clickButton(button: any) {
  assert.ok(button);
  const props = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
  return act(async () => { await button[props].onClick(); });
}

test('종목 관문 머리 줄은 세 언어에서 실제 월간·연간 선택을 따른다', async t => {
  const { root, container } = mount(t);
  t.mock.method(require('../src/hooks/useProStatus'), 'useProStatus', () => ({ isPro: false, ready: true, offers: [] }));
  const { ProPaywall } = require('../src/components/app/ProPaywall');
  const { PAYWALL_OPEN_KEY } = require('../src/lib/app/trialAnnounce');
  const offers = [{ plan: 'monthly', priceString: '$10' }, { plan: 'annual', priceString: '$80', trialDays: 7 }];
  for (const [locale, trial] of [['ko', '무료 체험'], ['ja', '無料体験'], ['en', 'start your free trial']]) {
    await act(async () => root.render(h(ProPaywall, {
      key: locale, locale, offers, hardGate: true, src: 'hard_gate_onestock', oneStockTicker: 'AMD',
      trialHead: true, annualTrialDefault: false, onClose() {},
    })));
    const headline = () => Array.from(container.getElementsByTagName('p') as ArrayLike<Element>)
      .find(el => el.hasAttribute('data-one-stock-gate'))?.textContent;
    const radio = (plan: string) => Array.from(container.getElementsByTagName('button') as ArrayLike<Element>)
      .find(el => el.getAttribute('data-plan') === plan)!;
    assert.ok(Number(localStorage.getItem(PAYWALL_OPEN_KEY)) > 0);
    assert.equal(radio('monthly').getAttribute('aria-checked'), 'true');
    assert.ok(headline()?.endsWith(' — PRO'));
    await clickButton(radio('annual'));
    assert.equal(radio('annual').getAttribute('aria-checked'), 'true');
    assert.ok(headline()?.endsWith(' — ' + trial));
    await clickButton(radio('monthly'));
    assert.ok(headline()?.endsWith(' — PRO'));
  }
});

test('다른 종목 Flow의 광고 버튼은 보상으로 해당 범위를 열고 PRO 버튼은 종목 관문을 연다', async t => {
  const { root, container, session } = mount(t);
  session.open('AMD');
  t.mock.method(require('../src/hooks/useProStatus'), 'useProStatus', () => ({
    isPro: false, ready: true, offers: [], iapAvailable: true,
  }));
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  const reward = t.mock.method(require('../src/services/adManager').adManager, 'showRewarded', async () => true);
  (window as any).dispatchEvent = () => true;
  const unlock = t.mock.fn();
  const { ValueWall } = require('../src/components/app/ValueWall');
  const draw = (scope: string) => act(async () => root.render(h(ValueWall, {
    key: scope, locale: 'ko', ticker: 'MSFT', title: 'Flow', unlockScope: scope, onUnlock: unlock,
  }, 'MSFT Flow')));
  await draw('flow_chain');
  await clickButton(container.getElementsByTagName('button')[0]);
  assert.equal(reward.mock.callCount(), 1);
  assert.equal(unlock.mock.callCount(), 1);
  assert.equal(session.gated, false);
  assert.equal(container.textContent, 'MSFT Flow');
  await draw('flow_dark');
  await clickButton(container.getElementsByTagName('button')[1]);
  assert.equal(session.gated, true);
  assert.equal(reward.mock.callCount(), 1);
});

for (const kind of ['limit', 'alertUpsell'] as const) test('종목 관문은 PRO 확인 뒤 원래 요청을 한 번 마무리한다 · ' + kind, async t => {
  const { root, container, session, localStorage } = mount(t);
  const { wlUI } = require('../src/lib/app/watchlistUI');
  const watch = require('../src/lib/app/watchlist');
  const store = watch.createWatchlistStore({ storage: () => localStorage });
  for (const ticker of ['AMD','NVDA','AAPL','IBM','ORCL']) store.add(ticker, 'onb', 5);
  t.mock.method(watch, 'getWatchlistStore', () => store);
  t.mock.method(require('../src/lib/app/widgetBridge'), 'startWidgetBridge', () => () => {});
  t.mock.method(require('../src/lib/app/watchlistFlags'), 'useWatchlistAlertsEnabled', () => true);
  const alerts = require('../src/lib/app/watchlistAlerts');
  t.mock.method(alerts, 'maybeResyncPriceAlerts', async () => {});
  t.mock.method(alerts, 'ensureAndroidAlertChannels', async () => {});
  t.mock.method(require('../src/lib/app/watchlistAnalytics'), 'trackWatchlist', () => {});
  const bottom = require('../src/components/app/watchlist/BottomSheet');
  t.mock.method(bottom, 'BottomSheet', () => null);
  t.mock.method(bottom, 'afterSheetHistory', async () => {});
  const pro = require('../src/lib/app/proEntitlement');
  let entitled = false;
  t.mock.method(pro, 'useWatchlistPro', () => ({ isPro: entitled }));
  t.mock.method(pro, 'getProSnapshot', () => ({ ready:true, isPro:entitled }));
  t.mock.method(pro, 'notifyProPurchased', () => { entitled = true; });
  const { storeProSignal } = require('../src/lib/app/gatePaywall');
  t.mock.method(storeProSignal, 'active', () => entitled);
  const add = t.mock.method(require('../src/components/app/watchlist/starActions'), 'addStar');
  let buying = false;
  t.mock.method(require('../src/lib/app/proPurchaseState').proPurchaseState, 'getSnapshot', () => buying);
  let pathname = '/app-view/watchlist';
  t.mock.method(require('../src/i18n/routing'), 'usePathname', () => pathname);
  const { WatchlistHost } = require('../src/components/app/watchlist/WatchlistHost');
  wlUI.closeSheet();
  wlUI.dismissToast();
  session.open('AMD');
  const ticker = 'MSFT';
  const ctx = { ticker, levels:{ S:100, pf:90, mp:95, cw:110, gf:null }, meta:{ price:100 } };
  await act(async () => root.render(h(WatchlistHost)));
  await act(async () => {
    if (kind === 'limit') assert.equal(await add(ticker, 'cmd'), 'limit');
    else wlUI.openSheet(require('../src/lib/app/watchlistAlertFlow').alertSheetForBell(false, ctx));
  });
  assert.equal(session.gated, true);
  assert.equal(wlUI.getSnapshot().sheet?.ticker, ticker);
  assert.equal(wlUI.getSnapshot().sheet?.oneStockPending, true);
  assert.equal(container.textContent, '');
  assert.equal(store.has(ticker), false);
  const pending = wlUI.getSnapshot().sheet;
  for (const doc of ['terms', 'privacy']) {
    for (pathname of ['/app-view/' + doc, '/app-view/watchlist']) {
      await act(async () => root.render(h(WatchlistHost)));
      assert.equal(wlUI.getSnapshot().sheet, pending);
      assert.equal(store.has(ticker), false);
    }
  }
  const paywall = t.mock.method(require('../src/components/app/ProPaywall'), 'ProPaywall', () => null);
  const onDone = () => {};
  const { HardGatePaywall } = require('../src/components/app/HardGatePaywall');
  await act(async () => root.render(h('div', {}, h(WatchlistHost), h(HardGatePaywall, {
    src:'hard_gate_onestock', oneStockTicker:'AMD', locale:'ko', offers:[], annualOn:false, onDone,
  }))));
  assert.equal(paywall.mock.calls.at(-1)?.arguments[0].onProConfirmed, kind === 'alertUpsell' ? onDone : undefined);
  if (kind === 'alertUpsell') {
    // 스토어 승인과 권한 확인 사이에 관문이 먼저 닫힌 경우.
    buying = true;
    await act(async () => publishOneStock(null));
    assert.equal(wlUI.getSnapshot().sheet?.oneStockPending, true);
  }
  await act(async () => { entitled = true; buying = false; publishOneStock(null); notifyOneStock(); });
  await act(async () => notifyOneStock());
  if (kind === 'limit') {
    assert.equal(wlUI.getSnapshot().sheet, null);
    assert.equal(store.has(ticker), true);
    assert.equal(add.mock.calls.filter(call => call.arguments[1] === 'restore').length, 1);
  } else {
    const settings = wlUI.getSnapshot().sheet;
    assert.equal(settings.kind, 'alertSettings');
    assert.equal(settings.ticker, ticker);
    assert.deepEqual(settings.levels, ctx.levels);
    assert.deepEqual(settings.meta, ctx.meta);
  }
  await act(async () => { wlUI.closeSheet(); wlUI.dismissToast(); });
});

test('캐시 삭제 전후 재시작의 신규 분류·회차·72시간·무료 종목이 같다', async t => {
  const { root, container, localStorage: store } = mount(t);
  mock('../src/lib/gift/useGift', { useGiftShare: () => ({}) });
  mock('../src/lib/invite/useInvite', { useInviteConfig: () => null });
  mock('../src/hooks/useProStatus', { useProStatus: () => ({ isPro: false, iapAvailable: false }) });
  mock('../src/services/adManager', { adManager: { needsPrivacyOptions: () => false } });
  mock('../src/lib/native/capacitorBridge', { getNativeAppVersion: async () => null, hapticImpact() {}, platform: () => 'web' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  hardGateCohort(store, true);
  createHardGateRuns().enter(store, false, 100);
  createOneStockSession(store, () => true, () => {}, () => {}).open('AMD');
  const pass = require('../src/lib/app/hardGateAdPass');
  const day = pass.adPassDay();
  pass.recordGateView(day); pass.recordGateView(day); pass.recordGateCancel();
  pass.recordAdPassReward({ day, required: 2 }, 'hard_gate_onestock');
  pass.recordAdPassReward({ day, required: 2 }, 'hard_gate_onestock');
  const passKeys = Object.keys(store).filter(key => key.startsWith('signumhq.app.hardGate.adPass.'));
  assert.equal(passKeys.length, 5);
  const passValues = passKeys.map(key => store.getItem(key));
  store.setItem('app-recent-tickers', '[]');
  store.setItem('temporary', 'yes');
  const afterRestart = (copy: Storage) => {
    const cohort = hardGateCohort(copy, false);
    const run = createHardGateRuns().enter(copy, false, 101);
    return [cohort, run, hardGateDue(run, 2), copy.getItem(ONE_STOCK_KEY)];
  };
  const expected = afterRestart(Object.assign(storage(), store));
  const Settings = require('../src/app/[locale]/app-view/settings/page').default;
  await act(async () => root.render(h(Settings)));
  const click = async (tag: string, label: string) => {
    let node: any = Array.from(container.getElementsByTagName(tag) as ArrayLike<Element>).find(el => el.textContent === label);
    while (node) {
      const props = Object.keys(node).find(k => k.startsWith('__reactProps$'));
      if (props && node[props].onClick) { await act(async () => node[props].onClick()); return; }
      node = node.parentNode;
    }
    assert.fail(label);
  };
  await click('div', '캐시 초기화');
  await click('button', '초기화');
  assert.equal(store.getItem('temporary'), null);
  assert.deepEqual(afterRestart(store), expected);
  assert.equal(store.getItem('app-recent-tickers'), null);
  assert.deepEqual(passKeys.map(key => store.getItem(key)), passValues);
  assert.ok(pass.adPassGranted(day));
});


function fromMain(file: string, ref = 'origin/main') {
  const ts = require('typescript');
  const source = execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
  const filename = path.resolve(file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const js = ts.transpileModule(source, { fileName: filename, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  (mod as any)._compile(js, filename);
  return mod.exports;
}

test('스위치 off의 cmd·관문 HTML을 origin/main과 비교, 카드 요청·종목 이벤트 0', async t => {
  const { root, container, events } = mount(t);
  publishOneStock(null);
  t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', (stage: string) => {
    if (stage.startsWith('onestock_')) events.push(stage);
  });
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return Response.json({}); });
  const file = 'src/app/[locale]/app-view/cmd/page.tsx';
  const current = require('../' + file).default;
  // 공시 배지는 종목별 GET을 모듈에 저장한다. 두 렌더 모두 빈 캐시에서 비교한다.
  delete require.cache[require.resolve('../src/components/app/DisclosureBadge')];
  const main = fromMain(file).default;
  ticker = 'IBM';
  const render = async (Page: typeof current) => {
    await act(async () => root.render(null));
    await act(async () => root.render(h(Page)));
    return { html: container.toString(), urls: urls.splice(0).sort() };
  };
  const compare = async (scenario: string) => {
    const result = await render(current);
    assert.deepEqual(result, await render(main));
    t.diagnostic(`off ${scenario} HTML·요청 일치, 각각 ${result.urls.length}회`);
  };
  await compare('오류');
  for (const isPro of [false, true]) {
    const hook = require('../src/hooks/useProStatus');
    t.mock.method(hook, 'useProStatus', () => ({ isPro, ready: true, offers: [], iapAvailable: false }));
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      urls.push(url);
      return Response.json(url.startsWith('/api/live/ticker?') ? { ticker, price: 100 } : {});
    });
    ticker = isPro ? 'AMZN' : 'INTC';
    await compare(isPro ? 'PRO' : '무료');
  }
  const { renderToStaticMarkup } = require('react-dom/server');
  const dashboard = 'src/app/[locale]/app-view/dash/page.tsx';
  const dash = require('../' + dashboard).default;
  assert.equal(renderToStaticMarkup(h(dash)), renderToStaticMarkup(h(fromMain(dashboard).default)));
  const paywall = 'src/components/app/ProPaywall.tsx';
  const originalSheet = fromMain(paywall).ProPaywall;
  const sheet = require('../' + paywall).ProPaywall;
  for (const locale of ['ko','ja','en']) for (const trialDays of [null, 7]) {
    const props = { locale, src:'hard_gate', hardGate:true, offers:[{ plan:'monthly', priceString:'$9', trialDays }], onClose() {} };
    assert.equal(renderToStaticMarkup(h(sheet, props)), renderToStaticMarkup(h(originalSheet, props)));
  }
  const { OneStockCard } = require('../src/components/app/OneStockCard');
  await act(async () => root.render(h(OneStockCard, { locale: 'ko' })));
  assert.equal(container.textContent, '');
  assert.deepEqual(urls, []);
  assert.deepEqual(events, []);
});

test('스위치 off 가 확인되면 delay 조회가 멈춰 있어도 바로 200 off(비상 끄기 지연 없음)', async () => {
  mock('../src/services/redisClient', {
    getAuthoritativeCache: async (key: string) => key === 'hard-gate:delay'
      ? new Promise(() => {})
      : { ok:true, value:0 },
  });
  for (const file of ['../src/services/gateConfigRead', gateRoute]) delete require.cache[require.resolve(file)];
  const started = Date.now();
  const response = await require(gateRoute).GET();
  assert.ok(Date.now() - started < 1000);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { on:false, ok:true });
});
