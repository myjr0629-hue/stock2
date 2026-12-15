import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { canReoffer, checkDue, checkReofferOnce, CHECK_INTERVAL, REOFFER_CHECK_KEY, claimReoffer, freeForReoffer, REOFFER_KEY, REOFFER_INTERVAL, reofferEnabled } from '@/lib/app/reoffer';
import { holdReoffer, reofferBlocked } from '@/lib/app/reofferPriority';
import { createHardGateRuns, hardGateDue } from '@/lib/app/hardGateDelay';
import { claimDay0, DAY0_KEY } from '@/lib/app/day0';
import { dailyDay, dailyShownToday, DAILY_PAYWALL_KEY } from '@/lib/app/dailyPaywall';
import { createGatePaywallSlot, decideFirstGatePaywall, decideNoFillPaywall, GATE_PAYWALL_DAY_KEY } from '@/lib/app/gatePaywall';
import { FIRST_RUN_SHOWN_KEY, PAYWALL_OPEN_KEY, TRIAL_ANNOUNCE_KEY, TRIAL_OFF_KEYS } from '@/lib/app/trialAnnounce';
import { codePurchaseSrc, isFunnelSrc } from '@/lib/app/funnelSchema';

function device() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}

const plan = { plan: 'annual', priceString: '$10', pkg: { product: { identifier: 'annual' } }, trialDays: 7 } as any;
const free = { entitlements: { active: {}, all: { pro: { isActive: false, periodType: 'NORMAL' } } }, activeSubscriptions: [] } as any;

test('만료 이력 허용, 유료·공유·구매·동기화·다른 시트·미확인 제외, 확인된 7일에만 표식', () => {
  assert.ok(freeForReoffer(free));
  assert.ok(!freeForReoffer(null));
  assert.ok(!freeForReoffer({ ...free, activeSubscriptions: ['paid'] }));
  assert.ok(!freeForReoffer({ ...free, activeSubscriptions: undefined }));
  assert.ok(!freeForReoffer({ ...free, entitlements: { active: { pro: { ownershipType: 'FAMILY_SHARED' } } } }));
  const s = { platform: 'ios', confirmedFree: true, pro: false, pending: false, sync: 'idle' as const,
    otherPaywall: false, busy: false, store: device(), launchedAt: 500 };
  assert.ok(canReoffer(s));
  assert.ok(canReoffer({ ...s, platform: 'android' }));
  for (const patch of [{ platform:'web' }, { confirmedFree:false }, { pro:true }, { pending:true }, { sync:'pending' },
    { sync:'failed' }, { otherPaywall:true }, { busy:true }, { store:null }, { store: { getItem() { throw Error(); } } }]) {
    assert.ok(!canReoffer({ ...s, ...patch } as any));
  }
  for (const offer of [[], [{ ...plan, trialDays: null }], [{ ...plan, trialDays: 3 }], [{ ...plan, plan: 'lifetime' }]]) {
    assert.ok(!claimReoffer(s, offer, 1000));
  }
  assert.equal(s.store.getItem(REOFFER_KEY), null);
  s.store.setItem(PAYWALL_OPEN_KEY, '500');
  assert.ok(!claimReoffer(s, [plan], 1000));
  s.store.setItem(PAYWALL_OPEN_KEY, '499');
  assert.ok(!claimReoffer(s, [plan], 1000)); // 이전 실행이지만 같은 현지 날짜
  s.store = device();
  assert.ok(claimReoffer(s, [plan], 1000));
  assert.ok(!claimReoffer(s, [plan], 999 + REOFFER_INTERVAL));
  assert.ok(claimReoffer(s, [plan], 1000 + REOFFER_INTERVAL));
  assert.ok(!claimReoffer({ ...s, store: { ...device(), setItem() {} } }, [plan]));
});

test('Upstash 1만 허용, 오류·시간 초과·HTTP 실패는 off', async t => {
  const { Redis } = require('@upstash/redis');
  const { GET } = require('../src/app/api/app/reoffer/route');
  let value: unknown;
  const reads: string[] = [];
  t.mock.method(Redis, 'fromEnv', () => ({ get: async (k: string) => {
    reads.push(k);
    if (value === 'error') throw Error();
    if (value === 'slow') return new Promise(() => {});
    return value;
  } }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (value of [null, 0, '0', true, '1', 1, 'error', 'slow']) {
    const result = GET();
    if (value === 'slow') t.mock.timers.tick(1500);
    const res = await result;
    assert.deepEqual(await res.json(), { on: value === 1 || value === '1' });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reads.splice(0), ['reoffer:on']);
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ on: true }, { status: 503 }));
  assert.ok(!await reofferEnabled());
});

test('재제안과 코드 결제 출처가 허용 목록·집계표에 있다', () => {
  const { SRCS } = require('../scripts/mkt-funnel.js');
  assert.equal(codePurchaseSrc('reoffer'), 'reoffer_code');
  for (const src of ['reoffer', 'reoffer_code']) assert.ok(isFunnelSrc(src) && SRCS.includes(src));
});

const now = new Date(2026, 11, 16, 12).getTime();
const eligible = (store = device()) => ({ platform: 'ios', confirmedFree: true, pro: false, pending: false,
  sync: 'idle' as const, otherPaywall: false, busy: false, store, launchedAt: now - 1000 });

test('day0 후 당일 콜드 스타트 2회차 유예·하드 관문·다른 판매 표식마다 거절, 자정 경계는 기기 날짜', () => {
  const store = device();
  createHardGateRuns().enter(store, false, now - 5000);
  assert.ok(claimDay0(store));
  const second = createHardGateRuns().enter(store, false, now - 1000);
  assert.equal(second.count, 2);
  assert.equal(hardGateDue(second, 3), 'pass');
  assert.equal(canReoffer(eligible(store), now), false);
  assert.ok(canReoffer(eligible(store), now + CHECK_INTERVAL));
  const midnight = new Date(2026, 11, 16).getTime();
  for (const [key, value] of [
    [DAY0_KEY, '1'], [PAYWALL_OPEN_KEY, String(midnight)], [DAILY_PAYWALL_KEY, dailyDay(now)],
    [GATE_PAYWALL_DAY_KEY, dailyDay(now)], [TRIAL_ANNOUNCE_KEY, String(midnight)],
    [FIRST_RUN_SHOWN_KEY, String(midnight)], ...TRIAL_OFF_KEYS.map(k => [k, 'past|' + dailyDay(now)]),
  ]) {
    const s = eligible();
    s.store.setItem(key, value);
    assert.equal(canReoffer(s, now), false, key);
  }
  const s = eligible();
  s.store.setItem(PAYWALL_OPEN_KEY, String(midnight - 1));
  assert.ok(canReoffer(s, now));
});

test('재제안 닫은 뒤 첫 광고 탭과 광고 미충전 모두 판매 없이 통과, 기록 실패는 노출 0', async () => {
  const s = eligible();
  assert.ok(claimReoffer(s, [plan], now));
  assert.ok(dailyShownToday(s.store, now));
  const gate = {
    state: () => ({ ready: true, iapAvailable: true, isPro: false }), slot: createGatePaywallSlot(),
    check: async () => { throw Error('추가 조회'); }, proNow: () => false,
    stillFree: () => !dailyShownToday(s.store, now), now: () => new Date(now),
  };
  const first = await decideFirstGatePaywall({ ...gate, readDay: () => s.store.getItem(GATE_PAYWALL_DAY_KEY),
    markDay: () => { throw Error('추가 노출'); } });
  assert.equal(first.kind, 'skip');
  const noFill = await decideNoFillPaywall({ ...gate, shownThisTap: dailyShownToday(s.store, now), ownSlot: 0 });
  assert.equal(noFill.kind, 'fallback');
  for (const blocked of [DAILY_PAYWALL_KEY, GATE_PAYWALL_DAY_KEY, REOFFER_KEY]) {
    const store = device();
    const write = store.setItem;
    store.setItem = (k, v) => { if (k !== blocked) write(k, v); };
    assert.ok(!claimReoffer(eligible(store), [plan], now));
  }
});

test('조회 표식 쓰기 실패·손상은 호출 0, 다른 마운트에서도 이전 호출이 끝날 때까지 단일 비행', async () => {
  const never = async () => { throw Error('중복 조회'); };
  const store = device();
  assert.equal(await checkReofferOnce({ ...store, setItem() {} }, never), null);
  store.setItem(REOFFER_CHECK_KEY, 'bad');
  assert.ok(!checkDue(store));
  let finish!: () => void;
  const first = checkReofferOnce(device(), () => new Promise<void>(resolve => { finish = resolve; }));
  assert.equal(await checkReofferOnce(device(), never), null);
  finish();
  await first;
});

function app(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const mock = (path: string, exports: object) => {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  };
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const events = new EventTarget();
  doc.addEventListener = events.addEventListener.bind(events);
  doc.removeEventListener = events.removeEventListener.bind(events);
  doc.visibilityState = 'visible';
  doc.querySelector = () => null;
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const store = device();
  const win = { document: doc, setTimeout, clearTimeout, location: { pathname: '/ko/app-view/dash' }, HTMLIFrameElement: class {}, localStorage: store,
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } };
  doc.defaultView = win;
  Object.assign(globalThis, { localStorage: store, document: doc, window: win, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['window', 'document', 'localStorage', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  const state = { on: true, pending: false, seen: false, reads: 0, offers: 0, plans: [plan],
    beforeOffers: () => {}, info: async () => free };
  delete require.cache[require.resolve('@/components/app/ReofferPaywall')];
  const signal = () => ({ isPro: false });
  mock('@/contexts/TierContext', { useTier: () => ({ confirmedFree: true, tier: 'guest', loading: false }) });
  mock('@/hooks/useBannerSuppression', { useBannerSuppression() {} });
  mock('@/lib/app/proEntitlement', { useWatchlistPro: signal, getProSnapshot: signal });
  mock('@/lib/app/funnelBeacon', { paymentSeenThisLaunch: () => state.seen });
  mock('@/lib/app/annualTrialDefault', { readAnnualTrialSwitch: async () => false });
  mock('@/lib/app/coveringSheet', { coveringSheet: () => false });
  mock('@/lib/app/redeem', { redeemReturnActive: () => false });
  mock('@/hooks/useReviewPrompt', { reviewBlockReason: () => null, reviewRequestedAt: () => 0 });
  mock('@/services/revenueCat', { isStoreFlowActive: () => state.pending, initRevenueCat: async () => true,
    getProOffers: async () => { state.offers++; state.beforeOffers(); return state.plans; } });
  mock('@revenuecat/purchases-capacitor', { Purchases: { invalidateCustomerInfoCache: async () => {},
    getCustomerInfo: async () => { state.reads++; return { customerInfo: await state.info() }; } } });
  mock('@/components/app/ProPaywall', { ProPaywall: (props: any) => props.trialHead && props.offers[0] === plan ? props.src : 'unexpected' });
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { requests.push(url); return Response.json({ on: state.on }); });
  const { ReofferPaywall } = require('@/components/app/ReofferPaywall');
  const resume = () => events.dispatchEvent(new Event('app:resume'));
  const tick = async (ms = 4900) => act(async () => { t.mock.timers.tick(ms); });
  const render = async (other?: any, key = 'a') => act(async () => {
    root.render(createElement(Fragment, null, other, createElement(ReofferPaywall, { key, locale: 'ko', pathname: '/app-view/dash' })));
  });
  return { state, store, render, requests, resume, tick, mock, container };
}

test('off는 SDK 호출 0 · 뒤늦은 응답과 결제 중 복귀 보호', async t => {
  const { state, store, render, requests, resume, tick, container } = app(t);
  state.on = false;
  await render();
  await tick();
  assert.deepEqual(requests, ['/api/app/reoffer']);
  assert.equal(state.reads, 0);
  assert.equal(store.getItem(REOFFER_CHECK_KEY), null);
  state.on = true;
  state.beforeOffers = () => { state.seen = true; };
  resume(); await tick();
  assert.equal(state.offers, 1);
  assert.equal(store.getItem(REOFFER_KEY), null);
  state.seen = false;
  state.beforeOffers = () => {};
  resume(); await tick();
  assert.equal(state.reads, 1);
  await tick(CHECK_INTERVAL);
  resume(); await tick();
  assert.equal(state.reads, 2);
  assert.equal(container.textContent, 'reoffer');
  state.pending = true;
  await act(async () => { resume(); });
  assert.equal(container.textContent, 'reoffer');
  state.pending = false;
  await act(async () => { resume(); });
  assert.equal(container.textContent, '');
  resume(); await tick();
  assert.equal(state.reads, 2);
});

test('자격 없음, 4.9초 간격 12회 복귀와 재마운트에서 고객·상품 각 1회, 24시간 경계', async t => {
  const { state, store, render, resume, tick, requests } = app(t);
  state.plans = [{ ...plan, trialDays: null }];
  await render();
  for (let i = 0; i < 12; i++) {
    if (i === 6) await render(null, 'relaunch');
    resume(); await tick();
  }
  assert.deepEqual([state.reads, state.offers, requests.length], [1, 1, 1]);
  assert.equal(store.getItem(REOFFER_KEY), null);
  const checked = Number(store.getItem(REOFFER_CHECK_KEY));
  assert.ok(!checkDue(store, checked + CHECK_INTERVAL - 1));
  assert.ok(checkDue(store, checked + CHECK_INTERVAL));
});

test('고객 조회 지연·시간 초과 중 12회 복귀에도 1건만 대기, 뒤늦은 응답 폐기', async t => {
  const { state, render, resume, tick, container } = app(t);
  let finish!: (value: any) => void;
  state.info = () => new Promise(resolve => { finish = resolve; });
  await render();
  for (let i = 0; i < 12; i++) { resume(); await tick(); }
  assert.equal(state.reads, 1);
  await act(async () => { finish(free); });
  assert.equal(state.offers, 0);
  assert.equal(container.textContent, '');
});

test('일일 페이월의 7초 대기와 스위치 응답을 기다리고, 나중에 다른 시트가 판정을 시작하면 즉시 닫는다', async t => {
  const { mock, state, render, tick, container } = app(t);
  mock('next/navigation', { usePathname: () => '/ko/app-view/dash' });
  mock('@/hooks/useProStatus', { useProStatus: () => ({ ready: true, trialsReady: true, iapAvailable: true, offers: [plan] }) });
  mock('@/lib/app/annualTrialDefault', { hasAnnualTrial: () => false });
  let finish!: (response: Response) => void;
  t.mock.method(globalThis, 'fetch', async (url: string) => url === '/api/app/daily-paywall'
    ? new Promise<Response>(resolve => { finish = resolve; }) : Response.json({ on: true }));
  const { DailyPaywallGate } = require('@/components/app/DailyPaywallGate');
  await render(createElement(DailyPaywallGate));
  await tick();
  assert.equal(state.reads, 0);
  await tick(3000);
  assert.equal(state.reads, 0);
  await act(async () => { finish(Response.json({ on: false })); });
  await tick();
  assert.equal(container.textContent, 'reoffer');
  let release!: () => void;
  await act(async () => { release = holdReoffer(); });
  assert.equal(container.textContent, '');
  await act(async () => { release(); });
  await tick();
  assert.equal(container.textContent, '');
});

test('만료 체험자 조회 4초 뒤 채점 대기 중 재제안 시점이 와도 만료 시트만 열린다', async t => {
  const { mock, state, render, tick, container, store } = app(t);
  const pro = { isActive: false, periodType: 'TRIAL', willRenew: false, store: 'PLAY_STORE',
    latestPurchaseDate: new Date(now - 31 * CHECK_INTERVAL).toISOString(),
    expirationDate: new Date(now - CHECK_INTERVAL).toISOString() };
  const snapshot = { platform: 'android', customerInfo: { ...free, entitlements: { active: {}, all: { pro } } } };
  let fresh!: (value: typeof snapshot) => void;
  let score!: (value: Response) => void;
  mock('@/services/trialRenewalOff', {
    beginTrialRenewalOffEntry() {},
    loadFreshTrialRenewalOff: () => new Promise(resolve => { fresh = resolve; }),
    verifyTrialRenewalOff: () => ({ result: Promise.resolve(snapshot), release() {} }),
  });
  mock('@/lib/app/trialPushReport', { reportTrialPush() {} });
  mock('@/lib/app/funnel', { trackFunnel() {} });
  mock('@/components/app/PaidRenewalOffSheet', {});
  mock('@/components/app/CancelReasonSheet', {});
  mock('@/components/app/watchlist/BottomSheet', {});
  for (const name of ['BlackFridaySheet', 'GiftAnnounceSheet', 'ProPaywall']) mock('@/components/app/' + name + '.module.css', {});
  mock('next/dynamic', { __esModule: true, default: () => (p: any) => p.src });
  mock('@capacitor/app', { App: { addListener: async () => ({ remove() {} }) } });
  Object.assign(globalThis, { MutationObserver: class { observe() {} disconnect() {} } });
  t.mock.method(globalThis, 'fetch', async (url: string) => url.startsWith('/api/earnings/scorecard?')
    ? new Promise<Response>(resolve => { score = resolve; }) : Response.json({ on: true }));
  const { TrialRenewalOffNotice } = require('@/components/app/TrialRenewalOffNotice');
  await render(createElement(TrialRenewalOffNotice, { locale: 'ko' }));
  await tick(4000);
  await act(async () => { fresh(snapshot); });
  assert.equal(typeof score, 'function');
  await tick(900);
  assert.ok(reofferBlocked());
  assert.equal(container.textContent, '');
  assert.equal(state.reads, 0);
  await act(async () => { score(Response.json({})); });
  assert.equal(container.textContent, 'trial_expired');
  await tick(10_000);
  assert.equal(container.textContent, 'trial_expired');
  assert.equal(store.getItem(REOFFER_KEY), null);
});

test('겹친 두 판정은 마지막 판정이 끝나야 해제되고, 자격을 읽는 중 새 시트가 오면 표시하지 않는다', async t => {
  const { render, state, tick, container, store } = app(t);
  const first = holdReoffer();
  const last = holdReoffer();
  await render();
  await act(async () => { first(); first(); });
  await tick();
  assert.equal(state.reads, 0);
  let release!: () => void;
  state.beforeOffers = () => { release = holdReoffer(); };
  await act(async () => { last(); });
  await tick();
  assert.equal(state.offers, 1);
  assert.equal(store.getItem(REOFFER_KEY), null);
  assert.equal(container.textContent, '');
  await act(async () => { release(); });
  assert.equal(reofferBlocked(), false);
});
