import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function stub(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule;
}

const phase = (amountMicros: number, currencyCode: string) => ({ price: { amountMicros, currencyCode } });
const regular = { fullPricePhase: phase(9_990_000, 'USD'), freePhase: phase(0, 'USD') };
const promo = { introPhase: phase(2_500_000, 'EUR'), fullPricePhase: phase(12_000_000, 'GBP') };
const pkg = { packageType: 'MONTHLY', product: {
  identifier: 'sub:monthly', price: 99, currencyCode: 'JPY', defaultOption: regular,
} };

function setup() {
  const storage = new Map<string, string>();
  const events: unknown[] = [];
  let at = Date.now();
  const state = { delayed: false, emptyReads: 0, reads: 0, platform: 'android', fail: false, blocked: false };
  const cap = {
    isNativePlatform: () => true, getPlatform: () => state.platform, isPluginAvailable: () => true,
    registerPlugin: () => ({
      linkRevenueCat: async () => {},
      logEvent: async (event: unknown) => {
        events.push(event);
        if (state.fail) throw Error('unavailable');
      },
    }),
  };
  const localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem(k: string, v: string) {
      if (state.blocked) throw Error('storage blocked');
      storage.set(k, v);
    },
  };
  Object.assign(globalThis, { window: { Capacitor: cap, localStorage, location: { hostname: 'app.test' } } });
  stub('@capacitor/core', { Capacitor: cap });
  stub('../src/config/iap', { IAP_LIVE: true, RC_API_KEY_ANDROID: true, RC_API_KEY_IOS: true,
    PRO_ENTITLEMENT_ID: 'pro', INDIA_PREPAID_BASE_PLAN_ID: 'weekly' });
  stub('../src/lib/app/funnel', { trackFunnelOutcome() {} });
  stub('../src/lib/app/ratingMoments', { announceProActivated() {} });
  stub('../src/lib/app/hardGate', { activeHardGateRun: () => null });
  let pro: Record<string, unknown>;
  function next(periodType: string, overrides = {}) {
    const date = new Date(at++).toISOString();
    pro = { isActive: true, isSandbox: false, ownershipType: 'PURCHASED', store: 'PLAY_STORE',
      productIdentifier: 'sub', productPlanIdentifier: 'monthly', periodType,
      originalPurchaseDate: date, latestPurchaseDate: date, ...overrides };
  }
  const info = (empty = false) => ({ customerInfo: { entitlements: { active: empty ? {} : { pro } } } });
  const buy = async () => info(state.delayed);
  stub('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: {
    setLogLevel: async () => {}, configure: async () => {}, purchasePackage: buy, purchaseSubscriptionOption: buy,
    invalidateCustomerInfoCache: async () => {}, getCustomerInfo: async () => { return info(++state.reads <= state.emptyReads); },
    restorePurchases: async () => info(),
  } });
  function restart() {
    // 새 구매 모듈과 훅에서 같은 WebView 저장소를 사용한다.
    for (const id of ['../src/services/revenueCat', '../src/hooks/useProStatus',
      '../src/lib/app/proPurchaseState', '../src/lib/app/redeem']) delete require.cache[require.resolve(id)];
    const { useProStatus } = require('../src/hooks/useProStatus');
    let hook: ReturnType<typeof useProStatus>;
    renderToStaticMarkup(createElement(function Probe() { hook = useProStatus('ko'); return null; }));
    return {
      buy: () => hook.purchase('monthly', 'settings', pkg),
      annual: () => hook.purchase('annual', 'gate_first', {
        packageType: 'ANNUAL', product: { ...pkg.product, identifier: 'sub:annual' },
      }),
      offer: (option: unknown = promo) => hook.purchaseOffer({ platform: 'android', pkg, option }, 'trial_expired_offer'),
      restore: () => hook.restore('settings'),
    };
  }
  return { state, events, restart, next };
}

test('쿠폰 시트에서 네 번째 조회로 처음 확인한 체험도 한 번만 전송', async t => {
  const { state, events, restart, next } = setup();
  state.delayed = true;
  state.emptyReads = 3;
  const hook = restart();
  const { runCouponPurchase } = require('../src/lib/app/couponGuide');
  const { refreshProAfterRedeem } = require('../src/lib/app/redeem');
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) =>
    timer(fn, ms === 3000 || ms === 8000 ? 0 : ms));
  next('TRIAL');
  const stages: string[] = [];
  const result = await runCouponPurchase({
    redeemOpened: true, codeAppliedConfirmed: true, purchase: hook.buy,
    recheck: (onProInfo?: (info: unknown) => void) => refreshProAfterRedeem('sheet', undefined, false, onProInfo),
    notifyPro: () => {}, track: (stage: string) => stages.push(stage),
  });
  assert.equal(result, 'pro');
  assert.equal(state.reads, 4);
  assert.deepEqual(stages, ['code_cta', 'code_pro']);
  assert.deepEqual(events, [{ name: 'trial_start' }]);
  state.delayed = false;
  await restart().buy();
  assert.equal(events.length, 1);
});

test('연간은 분리된 요금제와 접미사 모두 허용하고 첫 유료·체험만 판정', async () => {
  const { events, restart, next } = setup();
  const hook = restart();
  next('TRIAL', { productPlanIdentifier: 'annual' }); await hook.annual();
  next('NORMAL', { productIdentifier: 'sub:annual', productPlanIdentifier: null }); await hook.annual();
  next('INTRO', { productPlanIdentifier: 'annual', originalPurchaseDate: new Date(0).toISOString() }); await hook.annual();
  next('TRIAL', { productPlanIdentifier: null }); await hook.annual();
  next('TRIAL', { productPlanIdentifier: 'annual', ownershipType: 'FAMILY_SHARED' }); await hook.annual();
  assert.deepEqual(events, [{ name: 'trial_start' }, { name: 'purchase', currency: 'USD', value: 9.99 }]);
});

test('Play 구독은 소유 구분이 비어도(UNKNOWN) 체험·첫 유료를 보내고, 가족 공유는 뺀다', async () => {
  const { events, restart, next } = setup();
  const hook = restart();
  next('TRIAL', { ownershipType: 'UNKNOWN' }); await hook.buy();
  next('NORMAL', { ownershipType: 'UNKNOWN' }); await hook.buy();
  next('TRIAL', { ownershipType: 'FAMILY_SHARED' }); await hook.buy();
  assert.deepEqual(events, [{ name: 'trial_start' }, { name: 'purchase', currency: 'USD', value: 9.99 }]);
});

test('본인 구매 판정 — Play 는 가족 공유만, App Store 는 PURCHASED 만, 그 밖의 스토어는 모두 탈락', () => {
  const { isOwnStorePurchase } = require('../src/lib/app/trialStartRoute');
  const own = (store: string) => ['PURCHASED', 'UNKNOWN', 'FAMILY_SHARED'].map(ownershipType => isOwnStorePurchase({ store, ownershipType }));
  assert.deepEqual(own('PLAY_STORE'), [true, true, false]);
  assert.deepEqual(own('APP_STORE'), [true, false, false]);
  for (const store of ['STRIPE', 'PROMOTIONAL', 'UNKNOWN_STORE']) assert.deepEqual(own(store), [false, false, false]);
});

test('즉시 체험·재조회 할인 결제 → 같은 구매를 모듈 재시작 후 반대 경로로 재입력해도 각 1회', async () => {
  const { state, events, restart, next } = setup();
  let hook = restart();
  next('TRIAL');
  assert.deepEqual(await hook.buy(), { ok: true, isPro: true });
  await hook.buy();
  assert.equal(state.reads, 0);
  state.delayed = true;
  hook = restart();
  assert.deepEqual(await hook.buy(), { ok: true, isPro: true });
  next('INTRO');
  assert.deepEqual(await hook.offer(), { ok: true, isPro: true });
  assert.equal(state.reads, 2);
  state.delayed = false;
  await restart().offer();
  assert.deepEqual(events, [{ name: 'trial_start' }, { name: 'purchase', currency: 'EUR', value: 2.5 }]);
});

test('실제 기간과 구매 옵션에 맞는 금액·통화만 사용하고 불명확하면 둘 다 생략', async () => {
  const { events, restart, next } = setup();
  const hook = restart();
  next('NORMAL'); await hook.buy();
  next('NORMAL'); await hook.offer();
  next('INTRO'); await hook.buy();
  next('NORMAL'); await hook.offer({ introPhase: promo.introPhase });
  next('INTRO'); await hook.offer({ introPhase: phase(0, 'EUR') });
  next('INTRO'); await hook.offer({ introPhase: phase(100, 'xx') });
  next('TRIAL'); await hook.offer();
  assert.deepEqual(events, [
    { name: 'purchase', currency: 'USD', value: 9.99 }, { name: 'purchase', currency: 'GBP', value: 12 },
    { name: 'purchase' }, { name: 'purchase' }, { name: 'purchase' }, { name: 'purchase' }, { name: 'trial_start' },
  ]);
});

test('재조회에서 처음 확인한 체험은 금액 없이 1회, 재시작 후에도 같은 최초 구매는 제외', async () => {
  const { state, events, restart, next } = setup();
  state.delayed = true;
  const originalPurchaseDate = new Date().toISOString();
  next('TRIAL', { originalPurchaseDate, latestPurchaseDate: originalPurchaseDate });
  assert.deepEqual(await restart().buy(), { ok: true, isPro: true });
  assert.deepEqual(events, [{ name: 'trial_start' }]);
  next('TRIAL', { originalPurchaseDate, latestPurchaseDate: new Date(Date.now() + 1000).toISOString() });
  await restart().buy();
  assert.equal(state.reads, 2);
  assert.equal(events.length, 1);
});

test('샌드박스·갱신·다른 상품/요금제·과거 권한·복원·iOS는 전송하지 않는다', async () => {
  const { state, events, restart, next } = setup();
  const hook = restart();
  next('TRIAL', { isSandbox: true }); await hook.buy();
  next('NORMAL', { originalPurchaseDate: new Date(0).toISOString() }); await hook.buy();
  next('TRIAL', { productIdentifier: 'other' }); await hook.buy();
  next('TRIAL', { productPlanIdentifier: 'annual' }); await hook.buy();
  next('TRIAL', { latestPurchaseDate: new Date(0).toISOString() }); await hook.buy();
  next('NORMAL'); await hook.restore();
  state.delayed = true;
  next('INTRO', { isSandbox: true }); await hook.offer();
  assert.equal(state.reads, 1);
  state.platform = 'ios';
  next('TRIAL'); assert.deepEqual(await restart().buy(), { ok: true, isPro: true });
  assert.deepEqual(events, []);
});

test('저장소 차단·전송 거부에도 구매 성공 유지, 같은 모듈에서 재전송 없음', async () => {
  const { state, events, restart, next } = setup();
  state.blocked = state.fail = true;
  const hook = restart();
  next('TRIAL');
  assert.deepEqual(await hook.buy(), { ok: true, isPro: true });
  assert.deepEqual(await hook.buy(), { ok: true, isPro: true });
  assert.deepEqual(events, [{ name: 'trial_start' }]);
});

test('실구매 콜백과 지연 권한 경로 · 내 종목 도달/미도달/기존 화면 각 1회, 복원·오인은 제외', async t => {
  const { state, restart, next } = setup();
  const routes: string[] = [];
  stub('../src/lib/app/funnelBeacon', { trackFunnel: (stage: string, { src }: { src: string }) => routes.push(stage + '/' + src) });
  const target = new EventTarget();
  const location = { pathname: '/ko/app-view/dash' };
  let tick: (() => void) | undefined;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  Object.assign(window, {
    location, addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target),
    setInterval: (fn: () => void) => { assert.equal(tick, undefined); tick = fn; return 1; },
    clearInterval: () => { tick = undefined; },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const hook = restart();
  next('TRIAL'); await hook.restore();
  next('TRIAL', { productPlanIdentifier: 'annual' }); await hook.buy();
  next('TRIAL', { latestPurchaseDate: new Date(0).toISOString() }); await hook.buy();
  next('TRIAL', { isSandbox: true }); await hook.buy();
  next('NORMAL'); await hook.buy();
  await flush();
  assert.equal(tick, undefined);
  assert.deepEqual(routes.splice(0), ['trial_start_drop/tsd_product', 'trial_start_drop/tsd_time', 'trial_start_drop/tsd_sandbox']);
  next('TRIAL', { ownershipType: 'FAMILY_SHARED' }); await hook.buy(); await hook.buy();
  next('TRIAL', { ownershipType: 'UNKNOWN', store: 'APP_STORE' }); await hook.buy();
  await flush();
  assert.deepEqual(routes.splice(0), ['trial_start_drop/tsd_own_shared', 'trial_start_drop/tsd_own_unknown'], '같은 구매는 한 번만');
  next('TRIAL', { ownershipType: 'UNKNOWN' }); await hook.buy(); await hook.buy();
  const check = () => { assert.ok(tick); tick(); };
  check(); await flush();
  assert.deepEqual(routes.splice(0), ['trial_start_drop/tsd_pass_unknown'], '센 체험의 소유 구분이 비었음을 한 번 남긴다');
  assert.deepEqual(routes, [], '경로가 바뀌기 전에 성공을 세지 않는다');
  location.pathname = '/ko/app-view/watchlist/';
  check(); await flush();
  assert.equal(tick, undefined);
  assert.deepEqual(routes, ['trial_start_route/trial_watchlist']);
  delete require.cache[require.resolve('../src/lib/app/trialStartRoute')];
  const second = restart();
  await second.buy(); // 새 모듈에도 기기 표식 유지
  next('TRIAL'); await second.buy();
  location.pathname = '/en/app-view/settings';
  state.delayed = true;
  next('TRIAL'); await second.buy();
  assert.equal(state.reads, 1);
  now += 12_000;
  check(); await flush();
  assert.equal(tick, undefined);
  target.dispatchEvent(new Event('pagehide'));
  await flush();
  assert.deepEqual(routes, ['trial_start_route/trial_watchlist', 'trial_start_route/trial_already', 'trial_start_route/trial_other']);
});
