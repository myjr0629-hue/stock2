import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { createHardGateRuns, HARD_GATE_MARKED_AT_KEY, HARD_GATE_RUNS_KEY } from '@/lib/app/hardGateDelay';
import { createReverse24, REVERSE24_MS, REVERSE24_PERSIST_KEYS, reverse24, reverseArm } from '@/lib/app/reverse24';
import { codePurchaseSrc, reverse24Metric } from '@/lib/app/funnelSchema';

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) { data.set(k, v); },
    removeItem(k: string) { data.delete(k); },
  };
}

const ids = ['device-0', 'device-1'];
const id = (arm: string) => ids.find(v => reverseArm(v) === arm)!;
const now = 1800000000000;
const noop = () => {};

test('익명 기기 해시 1만 건 50:50 · 첫 실행만 배정, 중복 판정·재시작·대조군', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const sample = Array.from({ length: 10000 }, (_, i) => reverseArm('device-' + i));
  assert.equal(sample.filter(arm => arm === 'r').length, 5000);
  for (const arm of ['r', 'c']) {
    const local = storage();
    const run = createHardGateRuns().enter(local, false);
    const read = t.mock.fn(async () => true);
    const experiment = createReverse24(read, () => id(arm));
    const report = t.mock.fn();
    const first = experiment.enter(run, local, true, 'ios', report);
    assert.equal(experiment.enter(run, local, false, 'ios', report), first);
    await first;
    assert.equal(report.mock.callCount(), 1);
    assert.equal(report.mock.calls[0].arguments[0], arm);
    assert.equal(read.mock.callCount(), 1);
    const reboot = createReverse24(read, () => { throw Error(); });
    const second = createHardGateRuns().enter(local, false);
    await reboot.enter(second, local, false, 'android', report);
    assert.equal(reboot.arm(), arm);
    assert.equal(report.mock.callCount(), 1);
    assert.equal(reboot.active(), arm === 'r');
    reboot.saved();
    assert.equal(reboot.pending(), arm === 'r' ? 'save' : null);
    assert.equal(read.mock.callCount(), arm === 'r' ? 2 : 1);
    const web = createReverse24(read);
    await web.enter({ ...second }, local, false, 'web', report);
    assert.equal(web.phase(), 'off');
  }
});

test('기존 설치·표식 손상·웹·off·실패·저장 차단은 배정 0, 이후 회차 소급 발급 금지', async () => {
  for (const reason of ['marked', 'old', 'web', 'off', 'error', 'storage', 'stamp']) {
    const local = storage();
    if (reason === 'old') local.setItem(HARD_GATE_RUNS_KEY, '1');
    const run = createHardGateRuns().enter(local, false);
    if (reason === 'stamp') local.removeItem(HARD_GATE_MARKED_AT_KEY);
    if (reason === 'storage') local.setItem = noop;
    let enabled = reason !== 'off';
    const experiment = createReverse24(async () => {
      if (reason === 'error') throw Error();
      return enabled;
    }, () => id('r'));
    const report = () => assert.fail(reason);
    await experiment.enter(run, local, reason !== 'marked', reason === 'web' ? 'web' : 'ios', report);
    enabled = true;
    await experiment.enter(createHardGateRuns().enter(local, false), local, false, 'ios', report);
    assert.equal(experiment.phase(), 'off');
    assert.equal(experiment.arm(), undefined);
    const [key, device] = REVERSE24_PERSIST_KEYS;
    if (reason === 'off' || reason === 'error') {
      assert.equal(JSON.parse(local.getItem(key)!).arm, 'none');
      const reboot = createReverse24(async () => true);
      await reboot.enter(createHardGateRuns().enter(local, false), local, false, 'ios', report);
      assert.equal(reboot.arm(), undefined);
    } else assert.equal(local.getItem(key), null);
    assert.equal(local.getItem(device), null);
  }
});

test('첫 열람과 다른 종목 또는 저장 중 먼저 온 1회, 만료 1회, 24시간 경계와 시계 역행', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  for (const first of ['detail', 'save']) {
    const local = storage();
    const run = createHardGateRuns().enter(local, false);
    const exp = createReverse24(async () => true, () => id('r'));
    const result = exp.enter(run, local, true, 'ios', noop);
    exp.saved();
    await result;
    assert.equal(exp.pending(), null, '배정 전 행동은 소급하지 않는다');
    if (first === 'save') exp.saved();
    exp.detail('AMD');
    exp.detail('AMD');
    if (first === 'detail') assert.equal(exp.pending(), null);
    exp.detail('MSFT');
    exp.saved();
    assert.equal(exp.pending(), first);
    assert.ok(exp.consume(first as 'detail' | 'save'));
    assert.ok(!exp.consume('save'));
    t.mock.timers.tick(REVERSE24_MS - 1);
    await exp.enter(createHardGateRuns().enter(local, false), local, false, 'ios', noop);
    assert.equal(exp.pending(), null);
    assert.ok(exp.active());
    t.mock.timers.tick(1);
    assert.equal(exp.active(), false);
    assert.equal(exp.pending(), 'expiry');
    assert.ok(exp.consume('expiry'));
    assert.ok(!exp.consume('expiry'));
    t.mock.timers.setTime(run.markedAt + 1);
    const reboot = createReverse24(async () => true);
    await reboot.enter(createHardGateRuns().enter(local, false), local, false, 'ios', noop);
    assert.equal(reboot.phase(), 'done');
    assert.equal(reboot.pending(), null);
  }
});

test('콜드 스타트만 비상 스위치를 읽고 판정 뒤 응답은 다음 시작에만 반영한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const local = storage();
  const start = () => createHardGateRuns().enter(local, false);
  const report = t.mock.fn();
  const first = createReverse24(async () => true, () => id('r'));
  await first.enter(start(), local, true, 'android', report);
  let release!: (on: boolean) => void;
  const read = t.mock.fn(() => new Promise<boolean>(resolve => { release = resolve; }));
  const second = createReverse24(read);
  const pending = second.enter(start(), local, false, 'android', report);
  assert.ok(second.active());
  second.decideGate();
  release(false);
  await pending;
  second.saved();
  await second.enter(start(), local, false, 'android', report);
  assert.equal(second.pending(), 'save');
  assert.equal(read.mock.callCount(), 1);
  const failed = createReverse24(async () => { throw Error(); });
  await failed.enter(start(), local, false, 'android', report);
  assert.equal(failed.active(), false);
  assert.equal(failed.arm(), undefined);
  assert.equal(failed.pending(), null);
  const restored = createReverse24(async () => true);
  await restored.enter(start(), local, false, 'android', report);
  assert.equal(restored.pending(), 'save');
  const off = createReverse24(async () => false);
  await off.enter(start(), local, false, 'android', report);
  assert.equal(off.phase(), 'off');
  assert.equal(off.pending(), null);
  assert.equal(report.mock.callCount(), 1);
  assert.equal(local.getItem(HARD_GATE_MARKED_AT_KEY), String(now));
});

test('늦은 ON은 영구 none · 집계 제외, 정상 배정은 응답 시각부터 24시간', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  for (const late of [true, false]) {
    const local = storage();
    const run = createHardGateRuns().enter(local, false);
    let release!: (on: boolean) => void;
    const exp = createReverse24(() => new Promise(resolve => { release = resolve; }), () => id('r'));
    const report = t.mock.fn();
    const result = exp.enter(run, local, true, 'ios', report);
    assert.equal(exp.claimStart(), false);
    if (late) exp.finishOnboarding();
    t.mock.timers.tick(1000);
    release(true);
    await result;
    if (!late) exp.finishOnboarding();
    assert.deepEqual(report.mock.calls.map(c => c.arguments[0]), late ? [] : ['r']);
    const saved = JSON.parse(local.getItem(REVERSE24_PERSIST_KEYS[0])!);
    assert.equal(saved.arm, late ? 'none' : 'r');
    assert.equal(saved.startAt, late ? undefined : run.markedAt + 1000);
    assert.equal(exp.claimStart(), !late);
    assert.equal(exp.claimStart(), false);
    const reboot = createReverse24(async () => true);
    await reboot.enter(createHardGateRuns().enter(local, false), local, false, 'ios', report);
    assert.equal(reboot.active(), !late);
    assert.equal(reboot.claimStart(), false);
    if (late) {
      assert.equal(reboot.arm(), undefined);
      for (const stage of ['open', 'cta', 'buy_ok'] as const)
        assert.equal(reverse24Metric(stage, 'hard_gate', 'ios', reboot.arm()), null);
    } else {
      t.mock.timers.tick(REVERSE24_MS - 1);
      assert.ok(reboot.active());
      t.mock.timers.tick(1);
      assert.equal(reboot.phase(), 'expired');
    }
  }
});

test('Upstash GET은 1만 on, 미설정 off · 오류·기한 초과는 503, no-store', async t => {
  const { Redis } = require('@upstash/redis');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let value: unknown;
  let s1: unknown;
  t.mock.method(Redis, 'fromEnv', () => ({ mget(...keys: string[]) {
    assert.deepEqual(keys, ['reverse24:on', 'gate:s1']);
    if (value === 'slow') return new Promise(noop);
    if (value === 'error') throw Error();
    return Promise.resolve([value, s1]);
  } }));
  const { GET } = require('../src/app/api/app/reverse24/route');
  for (value of [1, '1', null, undefined, true, 0, 'error', 'slow']) {
    const pending = GET();
    if (value === 'slow') t.mock.timers.tick(1500);
    const response = await pending;
    assert.equal(response.status, value === 'error' || value === 'slow' ? 503 : 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), JSON.stringify({ on: value === 1 || value === '1' }));
  }
  value = 1;
  for (s1 of [1, '1', 0, true, null, 'yes']) {
    assert.equal(await (await GET()).text(), s1 === 1 || s1 === '1' ? '{"on":true,"s1":true}' : '{"on":true}');
  }
});

function stub(path: string, exports: object) {
  const key = require.resolve(path);
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as NodeModule;
}

test('실제 비콘 → 메모리 수신 → r/c 집계, 코드·Play 중복 노출·식별자 제외', async t => {
  const memory = new Map<string, number>();
  const work: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => work.push(fn()) });
  stub('@/services/redisClient', {
    getFromCache: async (key: string) => memory.get(key),
    setInCache: async (key: string, value: number) => memory.set(key, value),
  });
  stub('@capacitor/app', { App: { getInfo: async () => ({ version: '1.0' }) } });
  stub('@revenuecat/purchases-capacitor', { Purchases: { getStorefront: async () => ({}) } });
  const { POST } = require('@/app/api/funnel-hit/route');
  const { trackFunnel } = require('@/lib/app/funnelBeacon');
  Object.assign(globalThis, { window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } } });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return new Response(); });
  let arm: 'r' | 'c' = 'r';
  t.mock.method(reverse24, 'arm', () => arm);
  for (arm of ['r', 'c'] as const) {
    const src = arm === 'r' ? 'reverse24' : 'day0';
    trackFunnel('reverse24_assign', { src: 'app' });
    if (arm === 'r') trackFunnel('reverse24_start', { src: 'app' });
    trackFunnel('open', { src, reverseMoment: 'detail' });
    if (arm === 'c') trackFunnel('open', { src, arm: 't' });
    trackFunnel('open', { src, remind_line: 1 });
    for (const stage of ['cta', 'buy_ok', 'buy_cancel']) trackFunnel(stage, { src });
    trackFunnel('buy_ok', { src: codePurchaseSrc(src) });
  }
  await new Promise(resolve => setImmediate(resolve));
  for (const url of urls) {
    assert.doesNotMatch(url, /device|ticker|markedAt/);
    await POST(new server.NextRequest(new URL(url, 'https://local.test')));
    await Promise.all(work.splice(0));
  }
  const { reverse24Row } = require('../scripts/mkt-funnel.js');
  const [, ns, day] = [...memory.keys()].find(key => key.endsWith(':assign'))!.match(/^(\w+):reverse24:r:android:(.+):assign$/)!;
  for (const group of ['r', 'c']) {
    const row = await reverse24Row(ns, [day, 'other'], 'android', group, (keys: string[]) => keys.map(k => memory.get(k)));
    assert.match(row, /신규 1 · 제안 열림 1 · CTA 1 · 성공 1 · 취소 1/);
    assert.equal(row.includes('역체험 시작 1 · 두 번째 종목 1 · 저장 0 · 만료 0'), group === 'r');
  }
  assert.equal(reverse24Metric('open', 'reverse24', 'ios', 'c'), null);
  assert.equal(reverse24Metric('open', 'reverse24', 'web', 'r'), null);
  assert.equal(reverse24Metric('open', 'reverse24', 'ios', 'r', 'invalid')?.route, undefined);
});

test('실제 관문 2회차 · 역체험 중 기능 개방, 두 시점 제안, 만료 후 하드 관문 복귀', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  require.extensions['.css'] = mod => { mod.exports = {}; };
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.dispatchEvent = target.dispatchEvent.bind(target);
  let modal = false;
  doc.querySelector = () => modal ? {} : null;
  doc.visibilityState = 'visible';
  doc.documentElement.classList = { toggle: noop, remove: noop };
  const proto = Object.getPrototypeOf(doc.documentElement);
  proto.addEventListener = noop; proto.removeEventListener = noop; proto.style = { setProperty: noop };
  const local = storage();
  const win = { document: doc, localStorage: local, sessionStorage: storage(), HTMLIFrameElement: class {},
    location: { hostname: 'app.test', pathname: '/ko/app-view/dash', search: '' },
    addEventListener: noop, removeEventListener: noop, setTimeout, clearTimeout,
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, localStorage: local, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const key of ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key);
  });
  stub('@capacitor/core', { Capacitor: { isNativePlatform: () => false } });
  stub('next-intl', { useLocale: () => 'ko' });
  stub('next/dynamic', { __esModule: true, default: () => () => null });
  stub('@/i18n/routing', { usePathname: () => '/app-view/dash' });
  stub('@/contexts/TierContext', { useTier: () => ({ tier: 'free', confirmedFree: true, loading: false }) });
  stub('@/components/app/onboardingMode', { useOnbMode: () => 'v2' });
  stub('@/components/app/ExistingHardGate', {});
  stub('@/components/app/useHardGateAdPass', { useHardGateAdPass: () => ({ passed: false }) });
  stub('@/components/app/useOneStockAutoOpen', { useOneStockAutoOpen: () => ({}) });
  stub('@/components/app/useOneStock', {
    useOneStockOffer: (_: unknown, active: boolean) => { assert.equal(active, false); return {}; },
    usePublishedOneStock: noop, useDashboardAsk: noop,
  });
  stub('@/lib/app/coveringSheet', { coveringSheet: () => false });
  stub('@/lib/app/redeem', { redeemReturnActive: () => false });
  stub('@/lib/app/gateValue', { readGateValue: async () => null });
  stub('@/lib/app/foregroundProSync', { foregroundSyncState: () => 'idle' });
  stub('@/lib/app/return2', { return2: { enter: noop } });
  stub('@/services/fullScreenAdSession', { fullScreenAds: { isBusy: () => false } });
  stub('@/services/revenueCat', { isStoreFlowActive: () => false, subscribeStoreFlow: () => noop, initRevenueCat: async () => false });
  stub('@/lib/app/funnelBeacon', { observeFunnelPlatform: () => 'ios', trackFunnel: noop });
  let close!: () => void;
  stub('@/components/app/ProPaywall', {
    ProPaywall: (props: any) => {
      close = props.onClose;
      assert.ok(props.trialHead);
      assert.equal(props.src, 'reverse24');
      return h('span', {}, props.reverseMoment);
    },
  });
  const calls: boolean[] = [];
  stub('@/lib/app/hardGateStore', {
    prepareScheduledGate: async (sheet: Promise<unknown>) => {
      calls.push(false);
      return { module: await sheet, verdict: { decision: 'gate', offers: [{ plan: 'annual', trialDays: 7 }] } };
    },
  });
  stub('@/components/app/HardGatePaywall', {
    prepareHardGate: async (_: number, refresh: boolean) => {
      calls.push(refresh);
      return { decision: 'gate', offers: [{ plan: 'annual', trialDays: 7 }] };
    },
    HardGatePaywall: () => h('span', {}, 'hard_gate'),
  });
  const { HARD_GATE_KEY } = require('@/lib/app/hardGate');
  const { ONBOARDED_KEY } = require('@/lib/app/trialAnnounce');
  local.setItem(HARD_GATE_KEY, '1');
  local.setItem(REVERSE24_PERSIST_KEYS[1], id('r'));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(url === '/api/app/reverse24' || url === '/api/app/hard-gate');
    return Response.json({ on: true, delay: 2 });
  });
  await reverse24.enter(createHardGateRuns().enter(local, false), local, true, 'ios', noop);
  local.setItem(ONBOARDED_KEY, 'accepted');
  const { AppFirstRunOnboarding } = require('@/components/app/AppFirstRunOnboarding');
  stub('@/hooks/useProStatus', { useProStatus: () => ({ ready: true, isPro: false, offers: [] }) });
  stub('@/components/app/RedeemCodeLink', {});
  const { useFeaturePro, getProSnapshot } = require('@/lib/app/proEntitlement');
  const { useAppWatchlist, FREE_LIMIT } = require('@/lib/app/watchlist');
  stub('@/components/app/AppTickerLogo', { AppTickerLogo: () => null });
  stub('@/lib/native/capacitorBridge', { hapticNotification: noop });
  stub('@/lib/app/watchlistAnalytics', { trackWatchlist: noop });
  const { LongPressSheet } = require('@/components/app/watchlist/LongPressSheet');
  const { addStar } = require('@/components/app/watchlist/starActions');
  const { wlUI } = require('@/lib/app/watchlistUI');
  const { wlCopy } = require('@/components/app/watchlist/copy');
  const { useAdUnlockGate } = require('@/components/app/ValueWall');
  let access: unknown;
  function App() {
    const pro = useFeaturePro();
    const wl = useAppWatchlist();
    const wall = useAdUnlockGate('ko', undefined, 'cmd_ai');
    access = [wl.limit, wl.isPro, wl.proReady, pro.isPro, wl.unlocked, wall.isUnlocked, wall.isPro];
    return h('article', {}, pro.unlocked ? 'active' : 'free', h(AppFirstRunOnboarding, { onExistingGateSwitch: noop }));
  }
  const tick = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  await act(async () => root.render(h(App)));
  assert.equal(local.getItem(HARD_GATE_RUNS_KEY), '2');
  assert.equal(container.textContent, 'active');
  assert.equal(getProSnapshot().isPro, false);
  assert.deepEqual(access, [Infinity, false, true, false, true, true, false]);
  modal = true;
  await act(async () => { reverse24.detail('A'); reverse24.detail('B'); });
  await tick(500);
  assert.deepEqual(calls, []);
  modal = false;
  await tick(500);
  assert.equal(container.textContent, 'activedetail');
  await act(async () => close());
  await act(async () => {
    for (const ticker of ['MSFT', 'AMD', 'NVDA', 'AMZN', 'INTC', 'TSLA']) {
      assert.equal(await addStar(ticker, 'cmd'), 'added');
    }
  });
  assert.equal(wlUI.getSnapshot().toast.limit, FREE_LIMIT);
  assert.equal(wlUI.getSnapshot().toast.count, 6);
  wlUI.dismissToast();
  await act(async () => root.render(h(LongPressSheet, { loc:'ko', ticker:'ORCL', titleId:'title', onClose:noop, onNavigate:noop })));
  const label = container.textContent;
  assert.ok(label.includes(wlCopy('ko').lpFree(6, FREE_LIMIT)));
  assert.ok(!label.includes(wlCopy('ko').lpPro(6)));
  await act(async () => root.render(h(App)));
  await tick(500);
  assert.equal(container.textContent, 'active');
  doc.visibilityState = 'hidden';
  await tick(REVERSE24_MS - 1500);
  assert.equal(container.textContent, 'free');
  assert.deepEqual(access, [FREE_LIMIT, false, true, false, false, false, false]);
  assert.equal(await addStar('ORCL', 'cmd', null, { sheet:false }), 'limit');
  await tick(500);
  assert.deepEqual(calls, [true]);
  doc.visibilityState = 'visible';
  await tick(500);
  assert.equal(container.textContent, 'freeexpiry');
  await act(async () => close());
  assert.equal(container.textContent, 'freehard_gate');
  assert.deepEqual(calls, [true, true, false]);
});

test('S1 도달 보고서는 날짜별 shown·skip 합계를 플랫폼별로 구분한다', async () => {
  const { s1Row } = require('../scripts/mkt-funnel.js');
  const data = new Map([['fx:s1_offer_reach:s1_start:ios:d', 4], ['fx:s1_offer_reach:s1_shown:ios:d', 2],
    ['fx:s1_offer_reach:s1_shown:ios:e', 1], ['fx:s1_offer_reach:s1_pending:ios:d', 1]]);
  const read = (keys: string[]) => keys.map(k => data.get(k));
  assert.match(await s1Row('fx', ['d','e'], 'ios', read), /판정 4 · 보임 3 · PRO 0 · 결제 중 1/);
  assert.equal(await s1Row('fx', ['d','e'], 'android', read), '');
});
