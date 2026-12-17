import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement as h, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { fromMain } from './helpers/fromMain';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
require.extensions['.css'] = mod => { mod.exports = {}; };
let os = 'ios';
const cap = { isNativePlatform: () => os !== 'web', getPlatform: () => os };
const introPrice = { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7, cycles: 1 };
const offers = ['monthly', 'annual'].map(plan => ({ plan, priceString: 'PRICE-' + plan,
  pkg: { product: { identifier: plan, introPrice } } }));
const events: string[] = [];
const firstOffers: unknown[] = [];
const trackFunnel = (stage: string, opts: { src: string }) => {
  if (stage === 'hg_offer_at_open') firstOffers.push(opts);
  events.push(stage + '/' + opts.src);
};
stub('next/navigation', { useRouter: () => ({}) });
stub('@capacitor/core', { Capacitor: cap });
const sdk = { getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: {} } } }),
  checkTrialOrIntroductoryPriceEligibility: async () => ({}) };
stub('@revenuecat/purchases-capacitor', { Purchases: sdk });
stub('../src/services/revenueCat', { ...require('../src/services/revenueCat'), initRevenueCat: async () => true,
  rawProOffers: async () => offers, getProOffers: () => require('../src/services/revenueCat').withTrials(offers) });
stub('../src/lib/app/annualTrialDefault', { ...require('../src/lib/app/annualTrialDefault'), readAnnualTrialSwitch: async () => false });
stub('../src/lib/app/proEntitlement', { previewFlag: () => false, getProSnapshot: () => ({ isPro: false }), useWatchlistPro: () => ({ isPro: false }) });
const status = { isPro: false, ready: true, offers: [], purchasePending: false, storeFlowActive: false, purchase: async () => ({ ok: false, cancelled: true }) };
stub('../src/hooks/useProStatus', { useProStatus: () => status });
stub('../src/components/app/TrialReminderLine', { TrialReminderLine: () => null });
stub('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
stub('../src/lib/app/funnelBeacon', { ...require('../src/lib/app/funnelBeacon'), trackFunnel });
stub('../src/lib/app/funnel', { ...require('../src/lib/app/funnel'), trackFunnel });
stub('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
stub('../src/contexts/TierContext', { useTier: () => ({ confirmedFree: false, loading: false }) });
const { prepareHardGate, HardGatePaywall } = require('../src/components/app/HardGatePaywall');

function mount(t: TestContext) {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  doc.visibilityState = 'hidden';
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.dispatchEvent = target.dispatchEvent.bind(target);
  const proto = Object.getPrototypeOf(doc.documentElement);
  proto.addEventListener = proto.removeEventListener = proto.focus = () => {};
  proto.style = {}; proto.dataset = {};
  doc.defaultView = { document: doc, setTimeout, clearTimeout, Capacitor: cap, HTMLIFrameElement: class {}, location: { hostname: 'example.test', pathname: '' } };
  Object.assign(globalThis, { document: doc, window: doc.defaultView, HTMLElement: proto.constructor, IS_REACT_ACT_ENVIRONMENT: true });
  const el = doc.createElement('main');
  doc.documentElement.appendChild(el);
  const root = createRoot(el);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['document', 'window', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
    status.purchasePending = false;
  });
  return { doc, el, root };
}

const statuses = (status: number) => Object.fromEntries(offers.map(o => [o.plan, { status }]));
// 12/10 관문 12100657 뒤 단순화: 상품 읽기·자격 조회는 main 그대로, 관문이 열린 순간 체험 표시 여부만 센다(모름=체험 없음).
for (const [src, initial] of [
  ['hard_gate', 0], ['hard_gate_all', 0], ['hard_gate_onestock', 0],
  ['hard_gate_all', 2], ['hard_gate_onestock', 1], ['hard_gate', 2],
] as const) {
  test([src, initial].join(' ') + ' · 첫 표시 1회 계측·표시는 그대로·재질의 0', async t => {
    os = 'ios';
    const { doc, el, root } = mount(t);
    let calls = 0;
    t.mock.method(sdk, 'checkTrialOrIntroductoryPriceEligibility', () => { calls++; return Promise.resolve(statuses(initial)); });
    const prepared = await prepareHardGate(performance.now());
    assert.equal(prepared.decision, 'gate');
    events.length = 0;
    const props = { ...prepared, src, locale: 'ko', onDone() {} };
    const render = (visible: boolean) => act(async () => root.render(h(StrictMode, null, h(HardGatePaywall, { ...props, visible }))));
    const diagnostic = () => events.filter(e => e.startsWith('hg_ios_'));
    await render(false);
    await render(true);
    assert.deepEqual(diagnostic(), []);
    doc.visibilityState = 'visible';
    await act(async () => doc.dispatchEvent(new Event('visibilitychange')));
    const first = initial === 2 ? 'trial' : 'plain';
    assert.deepEqual(diagnostic(), ['hg_ios_' + first + '/' + src]);
    assert.equal(el.toString().includes('data-trial-days="7"'), initial === 2);
    await render(false); await render(true);
    await act(async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); });
    assert.equal(calls, 1, 'no re-ask');
    assert.deepEqual(diagnostic(), ['hg_ios_' + first + '/' + src], 'counted once');
  });
}

for (const platform of ['ios', 'android']) test(platform + ' · 정규 관문은 실제 선택 상품과 첫 카드만 기록', async t => {
  os = platform;
  const { doc, root } = mount(t);
  for (const [monthly, annual, plan, trial] of [
    [0, 7, 'annual', 'week'], [14, 0, 'monthly', 'other'], [0, 0, 'annual', 'none'],
  ] as const) {
    doc.visibilityState = 'hidden';
    firstOffers.length = 0;
    const render = (days: number[]) => act(async () => root.render(h(StrictMode, null, h(HardGatePaywall, {
      src:'hard_gate', locale:'en', annualOn:false, onDone() {},
      offers:offers.map((o, i) => ({ ...o, trialDays:days[i] })),
      gateValue:{ locale:'en', kind:'mine', ticker:'MSFT', why:'test', expiresAt:Date.now() + 60000 },
    }))));
    await render([7, 7]);
    await render([monthly, annual]);
    assert.deepEqual(firstOffers, []);
    doc.visibilityState = 'visible';
    await act(async () => doc.dispatchEvent(new Event('visibilitychange')));
    await render([7, 7]);
    assert.deepEqual(firstOffers, [{ src:'hard_gate', locale:'en', variant:'mine', gateOffer:{ phase:'regular', plan, trial } }]);
    await act(async () => root.render(null));
  }
});

for (const platform of ['android', 'web']) test(platform + ' · main 대비 관문 HTML·이벤트 동일', async t => {
  os = platform;
  const { doc, el, root } = mount(t);
  doc.visibilityState = 'visible';
  const lookup = t.mock.method(sdk, 'checkTrialOrIntroductoryPriceEligibility');
  const props = { offers, src: 'hard_gate_all', locale: 'ko', annualOn: false, onDone() {} };
  async function snapshot(Gate: typeof HardGatePaywall) {
    events.length = 0;
    await act(async () => root.render(h(Gate, props)));
    const snap = { html: el.toString(), events: [...events] };
    await act(async () => root.render(null));
    return snap;
  }
  const main = fromMain('src/components/app/ProPaywall.tsx').ProPaywall;
  const expected = await snapshot(() => h(main, { ...props, trialHead: true, hardGate: true, onClose: props.onDone }));
  assert.deepEqual(await snapshot(HardGatePaywall), expected);
  assert.equal(lookup.mock.callCount(), 0);
});
