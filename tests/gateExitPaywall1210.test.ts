import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { fromMain } from './helpers/fromMain';
import { assertGateHtml, gateNotices } from './helpers/hardGateNotice';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

require.extensions['.css'] = mod => { mod.exports = {}; };
const cap = { platform: 'android', isNativePlatform: () => cap.platform !== 'web', getPlatform: () => cap.platform };
const clean = { entitlements: { active: {}, all: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
const monthly = { plan: 'monthly', pkg: { product: { identifier: 'monthly', currencyCode: 'USD' } }, priceString: 'STORE-R' };
const annual = { plan: 'annual', pkg: { product: { identifier: 'annual', currencyCode: 'USD' } }, priceString: 'STORE-A' };
const offer = { platform: 'android', pkg: monthly.pkg, priceString: 'STORE-D', regularPriceString: 'STORE-R', pct: 50 };
// ★12/10 iOS — 끝난 무료 코드 이력(애플 스토어, TRIAL/INTRO, 결제 0)
const day = 24 * 3600 * 1000;
const lapsedPro = (periodType: string) => ({ isActive: false, willRenew: false, periodType, store: 'APP_STORE', productIdentifier: 'com.signumhq.app.pro.monthly',
  originalPurchaseDate: new Date(Date.now() - 40 * day).toISOString(), latestPurchaseDate: new Date(Date.now() - 40 * day).toISOString() });
const lapsed = (periodType: string) => ({ entitlements: { active: {}, all: { pro: lapsedPro(periodType) } }, activeSubscriptions: [],
  allPurchasedProductIdentifiers: ['com.signumhq.app.pro.monthly'], nonSubscriptionTransactions: [] });
let customer: object = clean;
let storePlans: object[] = [monthly];
const hits: string[] = [];
const trackFunnel = (stage: string, p: { src: string }) => hits.push(stage + '/' + p.src);
let paid = 0;
const regularPurchases: unknown[] = [];
let hold: Promise<void> | null = null;
let holding = false;
let offerResult: { ok: boolean; isPro: boolean } = { ok: true, isPro: true };
stub('next/navigation', { useRouter: () => ({}) });
stub('@capacitor/core', { Capacitor: cap });
stub('@revenuecat/purchases-capacitor', { Purchases: { getCustomerInfo: async () => ({ customerInfo: clean }), addCustomerInfoUpdateListener: async () => null } });
stub('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
stub('../src/contexts/TierContext', { useTier: () => ({ confirmedFree: true, loading: false }) });
stub('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
stub('../src/components/app/TrialReminderLine', { TrialReminderLine: () => null });
stub('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
stub('../src/services/indiaPrepaid', { loadIndiaPrepaid: async () => 'not_in' });
stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async () => ({ platform: cap.platform, customerInfo: customer }) });
stub('../src/services/revenueCat', { ...require('../src/services/revenueCat'), initRevenueCat: async () => true,
  rawProOffers: async () => storePlans, withTrials: async () => storePlans, loadExpiredOffer: async () => { if (hold) { holding = true; await hold; } return offer; },
  purchasePro: async (_plan: string, pkg: unknown) => {
    regularPurchases.push(pkg);
    return { ok: false, isPro: false, cancelled: true };
  },
  purchaseExpiredOffer: async (o: unknown) => { assert.equal(o, offer); paid++; return offerResult; },
});
stub('../src/lib/app/funnelBeacon', { ...require('../src/lib/app/funnelBeacon'), trackFunnel });
stub('../src/lib/app/funnel', { ...require('../src/lib/app/funnel'), trackFunnel, noteFunnelSrc() {} });
const granted: boolean[] = [];
stub('../src/lib/app/proEntitlement', { notifyProPurchased: (pro: boolean) => granted.push(pro), previewFlag: () => false, getProSnapshot: () => ({ isPro: false }), useWatchlistPro: () => ({ isPro: false }) });

// 'approved, PRO late' 는 맨 앞 — 다른 시나리오의 늦은 권한 신호가 섞이지 않게, 끝에서 남은 승인 대기 상태를 정리한다.
for (const scenario of ['approved, PRO late', 'off', 'offline', 'timeout', 'ios', 'web', 'required back', 'ask X', 'ask X off', 'ask X trial', 'no monthly', 'legal roundtrip', 'Play cancel', 'switch during recheck', 'ios lapsed code', 'ios lapsed paid', 'ios lapsed cancel', 'ios gate week', 'ios week', 'ios annual week', 'ios other trial', 'ios missing price'] as const) {
  test(scenario + ' · 실제 관문, 할인 카드와 기존 구매 훅', async t => {
    granted.length = 0;
    hits.length = 0;
    cap.platform = ['ios', 'web'].includes(scenario) ? scenario : scenario.startsWith('ios ') ? 'ios' : 'android';
    const week = scenario === 'ios week' || scenario === 'ios annual week';
    const trialOffer = week || scenario === 'ios other trial' || scenario === 'ios missing price';
    customer = trialOffer || scenario === 'ios lapsed code' || scenario === 'ios lapsed cancel' || scenario === 'ios gate week' ? lapsed('TRIAL')
      : scenario === 'ios lapsed paid' ? lapsed('INTRO') : clean;   // INTRO = 유료 첫 달 오퍼 코드일 수 있음 → 제외
    offer.platform = cap.platform === 'ios' ? 'ios' : 'android';
    storePlans = scenario === 'ask X trial' || scenario === 'ios gate week' ? [{ ...monthly, trialDays: 7 }] : [monthly];
    if (trialOffer) storePlans = scenario === 'ios annual week' ? [monthly, { ...annual, trialDays: 7 }]
      : [{ ...monthly, trialDays: scenario === 'ios other trial' ? 14 : 7, priceString: scenario === 'ios missing price' ? '' : monthly.priceString }];
    t.after(() => { customer = clean; offer.platform = 'android'; storePlans = [monthly]; });
    offerResult = scenario === 'approved, PRO late' ? { ok: true, isPro: false } : { ok: true, isPro: true };
    paid = 0;
    regularPurchases.length = 0;
    { const { proPurchaseState } = require('../src/lib/app/proPurchaseState'); for (let i = 0; i < 400 && proPurchaseState.getSnapshot(); i++) await new Promise(r => setTimeout(r, 5)); }
    const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
    const target = new EventTarget();
    doc.visibilityState = 'visible';
    doc.addEventListener = target.addEventListener.bind(target);
    doc.removeEventListener = target.removeEventListener.bind(target);
    doc.dispatchEvent = target.dispatchEvent.bind(target);
    const proto = Object.getPrototypeOf(doc.documentElement);
    const events = new WeakMap<object, EventTarget>();
    const listeners = (el: object) => { if (!events.has(el)) events.set(el, new EventTarget()); return events.get(el)!; };
    proto.addEventListener = function(...args: [string, EventListener]) { listeners(this).addEventListener(...args); };
    proto.removeEventListener = function(...args: [string, EventListener]) { listeners(this).removeEventListener(...args); };
    proto.dispatchEvent = function(e: Event) { return listeners(this).dispatchEvent(e); };
    proto.dataset = {}; proto.style = {}; proto.focus = () => {};
    const values = new Map();
    const store = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
    doc.defaultView = { document: doc, localStorage: store, sessionStorage: store, Capacitor: cap, HTMLIFrameElement: class {},
      location: { pathname: '', hostname: 'app.test' }, setTimeout, clearTimeout };
    Object.assign(globalThis, { document: doc, window: doc.defaultView, HTMLElement: proto.constructor, IS_REACT_ACT_ENVIRONMENT: true });
    // 직전 시나리오의 결제 승인이 같은 밀리초의 revoke보다 우선하므로 기기 상태도 분리한다.
    const gatePaywall = require('../src/lib/app/gatePaywall');
    const previousSignal = gatePaywall.storeProSignal;
    const storeProSignal = gatePaywall.createStoreProSignal();
    gatePaywall.storeProSignal = storeProSignal;
    t.after(() => { gatePaywall.storeProSignal = previousSignal; });
    const { HardGatePaywall } = require('../src/components/app/HardGatePaywall');
    let requests = 0, done = 0, dismiss = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.equal(url, '/api/app/exit-offer'); requests++;
      if (scenario === 'timeout') return new Promise(() => {});
      if (scenario === 'offline') throw Error('offline');
      return Response.json({ on: scenario !== 'off' && scenario !== 'ask X off' });
    });
    const ask = trialOffer || ['ask X', 'ios', 'web', 'ask X off', 'ask X trial', 'ios lapsed code', 'ios lapsed paid'].includes(scenario);
    const gateOffers = scenario === 'no monthly' ? [annual] : scenario === 'legal roundtrip' ? [monthly, annual] : storePlans;
    let setShown: (v: boolean) => void = () => {};
    function Gate() {
      const [closed, setClosed] = useState(false);
      const [shown, setS] = useState(true); setShown = setS;
      return closed ? null : h(HardGatePaywall, { visible: shown, locale: 'ko', offers: gateOffers, annualOn: scenario === 'no monthly' || scenario === 'ios annual week',
        src: ask ? 'hard_gate_onestock' : 'hard_gate_all', ask: ask ? 'a' : undefined,
        askSession: { claimAskEvent() {}, dismissAsk() { dismiss++; setClosed(true); } },
        onDone() { done++; setClosed(true); } });
    }
    const el = doc.createElement('main'); doc.documentElement.appendChild(el);
    const root = createRoot(el);
    t.after(async () => { await act(async () => root.unmount()); });
    await act(async () => root.render(h(Gate)));
    const original = el.toString();
    if (['off', 'offline', 'timeout'].includes(scenario)) {
      const baseline = doc.createElement('main');
      const baseRoot = createRoot(baseline);
      const { ProPaywall } = fromMain('src/components/app/ProPaywall.tsx', 'd63aefd1d');
      await act(async () => baseRoot.render(h(ProPaywall, { locale: 'ko', offers: [monthly], src: 'hard_gate_all',
        hardGate: true, trialHead: true, onClose() {} })));
      assertGateHtml(original, baseline.toString(), gateNotices.ko.trial, gateNotices.ko.paid);
      await act(async () => baseRoot.unmount());
    }
    const button = (attr: string, value: string) => Array.from(el.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.getAttribute(attr) === value);
    const tap = async (b?: Element) => {
      assert.ok(b);
      const key = Object.keys(b).find(k => k.startsWith('__reactProps$'))!;
      await act(async () => { await (b as any)[key].onClick(); });
    };
    const back = () => act(async () => {
      const { handleGateBack } = require('../src/components/native/NativeAppProvider');
      const overlay = el.firstChild;
      doc.querySelector = (selector: string) => selector === '[data-hard-gate]' ? {
        querySelector: () => null, contains: (target: Element) => target === overlay,
      } : null;
      doc.elementFromPoint = () => ({ closest: (selector: string) => selector === '[data-pro-paywall]' ? overlay : null });
      assert.equal(handleGateBack(), true);
    });
    const cta = () => Array.from(el.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === 'PRO로 바로 열기');
    // 12/10 r3 수리: 스위치·고객·옵션은 관문이 보일 때 한 번 미리 읽고, 거절 순간엔 기다리지 않는다.
    await act(async () => { for (let i = 0; i < 200 && (i < 10 || (cap.platform !== 'web' && requests === 0)); i++) await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
    assert.equal(requests, Number(cap.platform !== 'web'), 'prefetch request count');
    assert.equal(el.toString(), original, 'prefetch does not change the gate');
    const shownFirst = hits.filter(s => s.endsWith('/gate_exit_offer'));
    hits.length = 0;
    if (cap.platform === 'android') assert.deepEqual(shownFirst, []);   // 안드는 지금처럼 거절한 뒤에만
    if (ask) await tap(button('aria-label', '닫기'));
    else if (scenario === 'ios gate week') {
      // 1/1 체험을 받을 수 있는 사람에게는 할인을 먼저 띄우지 않는다
      assert.deepEqual(shownFirst, []); assert.equal(button('data-plan', 'monthly-offer'), undefined); return;
    } else if (scenario === 'ios lapsed cancel') {
      // 1/1 체험을 이미 쓴 iOS 사용자 — 결제창을 취소하지 않아도 준비된 첫 달 할인이 바로 보이고 골라져 있다
      assert.deepEqual(shownFirst, ['open/gate_exit_offer', 'price_offer_shown/gate_exit_offer']); hits.push(...shownFirst);
      assert.equal(button('data-plan', 'monthly-offer')?.getAttribute('aria-checked'), 'true'); assert.equal(regularPurchases.length, 0);
    } else if (scenario === 'Play cancel' || scenario === 'approved, PRO late' || scenario === 'switch during recheck') await tap(cta());
    else await back();
    assert.equal(requests, Number(cap.platform !== 'web'), 'requests after action');
    if (scenario === 'ask X off') {
      assert.equal(dismiss, 1, 'switch off → X closes at once, no wait'); assert.ok(!hits.some(s => s.includes('gate_exit_offer'))); return;
    }
    // 스토어가 무료 체험을 주는 사람 → «오늘 결제» 할인으로 체험을 덮지 않고 바로 닫힌다
    if (scenario === 'ask X trial') {
      assert.equal(dismiss, 1); assert.ok(!hits.some(s => s.includes('gate_exit_offer'))); return;
    }
    if (scenario === 'no monthly') {
      assert.equal(el.toString(), original, 'no regular monthly card → no discount'); assert.ok(!hits.some(s => s.includes('gate_exit_offer'))); return;
    }
    // iOS 이력 없음(새 설치)·결제 이력 있음 → 애플 프로모션 오퍼 대상 아님 → 바로 닫힘
    if (scenario === 'ios' || scenario === 'web' || scenario === 'ios lapsed paid') {
      assert.equal(dismiss, 1); assert.ok(!hits.some(s => s.includes('gate_exit_offer'))); return;
    }
    if (['off', 'offline', 'timeout'].includes(scenario)) {
      assert.equal(el.toString(), original); assert.ok(!hits.some(s => s.includes('gate_exit_offer'))); return;
    }
    if (week) {
      const plan = scenario === 'ios annual week' ? 'annual' : 'monthly';
      const assertTrial = () => {
        assert.match(el.toString(), /data-trial-steps=/);
        assert.ok(el.textContent.includes('오늘은 결제되지 않습니다.'));
        assert.ok(el.textContent.includes('체험 종료 24시간 전까지'));
        assert.ok(el.textContent.includes('7일 무료로 시작'));
      };
      assertTrial();
      assert.equal(button('data-plan', plan)?.getAttribute('aria-checked'), 'true');
      assert.equal(button('data-plan', 'monthly-offer')?.getAttribute('aria-checked'), 'false');
      assert.equal(hits.filter(x => x === 'price_offer_shown/gate_exit_offer').length, 1);
      await tap(Array.from(el.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === '7일 무료로 시작'));
      assert.deepEqual(regularPurchases, [plan === 'monthly' ? monthly.pkg : annual.pkg]);
      assert.equal(paid, 0);
      assertTrial();
      await tap(button('data-plan', 'monthly-offer'));
      assert.doesNotMatch(el.toString(), /data-trial-steps=/);
      await act(async () => setShown(false));
      await act(async () => setShown(true));
      assert.equal(button('data-plan', 'monthly-offer')?.getAttribute('aria-checked'), 'true');
      assert.equal(hits.filter(x => x === 'price_offer_shown/gate_exit_offer').length, 1);
      if (plan === 'monthly') {
        await tap(cta());
        assert.equal(paid, 1);
      } else {
        await tap(button('aria-label', '닫기'));
        assert.equal(button('data-plan', 'monthly-offer'), undefined);
        assertTrial();
        assert.equal(paid, 0);
      }
      return;
    }
    assert.equal(button('data-plan', 'monthly-offer')?.getAttribute('aria-checked'), 'true');
    if (scenario === 'ios missing price') return;
    for (const text of ['STORE-D', 'STORE-R', '50% 할인', '자동 갱신']) assert.ok(el.toString().includes(text), text);
    assert.equal(dismiss + done, 0);
    if (scenario === 'legal roundtrip') {
      await tap(button('data-plan', 'annual'));
      assert.equal(button('data-plan', 'annual')?.getAttribute('aria-checked'), 'true');
      await act(async () => setShown(false));
      await act(async () => setShown(true));
      assert.equal(button('data-plan', 'annual')?.getAttribute('aria-checked'), 'true', 'annual choice kept after legal page');
      assert.equal(button('data-plan', 'monthly-offer')?.getAttribute('aria-checked'), 'false');
      assert.equal(hits.filter(x => x === 'price_offer_shown/gate_exit_offer').length, 1, 'impression counted once');
      assert.equal(paid, 0);
      return;
    }
    if (scenario === 'switch during recheck') {
      let release!: () => void; hold = new Promise(r => { release = r; });
      const b = cta()!; const key = Object.keys(b).find(k => k.startsWith('__reactProps$'))!;
      let pending!: Promise<unknown>;
      holding = false;
      await act(async () => { pending = (b as any)[key].onClick(); for (let i = 0; i < 400 && !holding; i++) await new Promise(r => setTimeout(r, 5)); });
      assert.ok(holding, 'purchase reached the price re-check');
      await tap(button('data-plan', 'monthly')); // 재확인 중 정가 월간으로 바꿈
      assert.equal(button('data-plan', 'monthly')?.getAttribute('aria-checked'), 'true');
      await act(async () => { hold = null; release(); await pending; });
      assert.equal(paid, 0, 'plan changed during recheck → no discount purchase');
      return;
    }
    if (scenario === 'approved, PRO late') {
      hits.length = 0; // 첫 탭(정가 결제 → 취소)의 관문 CTA 는 정상 집계 — 할인 구매 탭만 본다
      await tap(cta());
      assert.deepEqual(granted, []);
      assert.equal(paid, 1); assert.equal(done, 1, 'approved discount closes the gate even before PRO syncs');
      assert.equal(hits.filter(x => x === 'cta/gate_exit_offer').length, 1);
      assert.equal(hits.filter(x => x.startsWith('cta/hard_gate')).length, 0, 'no double count');
      require('../src/lib/app/proPurchaseState').proPurchaseState.confirm(); // PRO 확인이 도착한 것으로 정리
      return;
    }
    if (scenario === 'Play cancel' || scenario === 'ios lapsed cancel') {
      await tap(cta());
      assert.deepEqual(granted, [true]);
      assert.equal(paid, 1); assert.equal(done, 1); assert.equal(el.firstChild, null); assert.ok(storeProSignal.active());
      for (const stage of ['open', 'price_offer_shown', 'cta', 'price_offer_tap', 'buy_ok', 'price_offer_success']) {
        assert.equal(hits.filter(s => s === stage + '/gate_exit_offer').length, 1, stage);
      }
    } else {
      if (ask) await tap(button('aria-label', '닫기')); else await back();
      assert.equal(el.toString(), original); assert.equal(done + dismiss, 0);
      if (ask) { await tap(button('aria-label', '닫기')); assert.equal(dismiss, 1); }
    }
    assert.equal(requests, 1);
  });
}
