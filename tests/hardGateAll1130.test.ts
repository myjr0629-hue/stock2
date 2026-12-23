import assert from 'node:assert/strict';
import type Module from 'node:module';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { act, createElement as h, Fragment, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { fromMain } from './helpers/fromMain';
import { assertGateHtml, beforeGateTrialNotice, gateNotices, stripTrustLine } from './helpers/hardGateNotice';
import { HARD_GATE_KEY, hardGateCohort, hardGateDecision } from '../src/lib/app/hardGate';
import { ONBOARDED_KEY } from '../src/lib/app/trialAnnounce';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('독립 GET · 원본 스위치와 무관 · 실패/시간 초과 off', async t => {
  let answer = async () => ({ ok: true, value: null as unknown });
  const keys: string[] = [];
  mockModule('../src/services/redisClient', { getAuthoritativeCache(key: string) { keys.push(key); return answer(); } });
  const { GET } = require('../src/app/api/app/hard-gate-all/route');
  const previous = process.env.HARD_GATE_ALL_ON;
  delete process.env.HARD_GATE_ALL_ON;
  t.after(() => { if (previous === undefined) delete process.env.HARD_GATE_ALL_ON; else process.env.HARD_GATE_ALL_ON = previous; });
  async function check(on: boolean) {
    const response = await GET();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { on });
  }
  for (const value of [null, 0, '0', true, 1, '1']) {
    answer = async () => ({ ok: true, value });
    await check(value === 1 || value === '1');
  }
  answer = async () => ({ ok: false, value: 1 });
  await check(false);
  answer = async () => { throw new Error(); };
  await check(false);
  answer = () => new Promise(() => {});
  await check(false);
  const reads = keys.length;
  process.env.HARD_GATE_ALL_ON = '1';
  await check(true);
  assert.equal(keys.length, reads);
  assert.deepEqual([...new Set(keys)], ['hard-gate-all:on']);
});

const priced = { plan: 'monthly', priceString: '₩11,900', pkg: { product: { identifier: 'monthly' } } } as const;
let active: Record<string, object> | null = {};
let expires: string | undefined;
let observedAt = 0;
let purchasesPending = false;
let available = true;
let plans: (typeof priced)[] = [priced];
let afterOffers = () => {};
let freshReads = 0;
const events: string[] = [];
const platform = { isNativePlatform: () => true, getPlatform: () => 'ios' };

require.extensions['.css'] = m => { m.exports = {}; };
mockModule('next/navigation', { useRouter: () => ({}) });
mockModule('../src/lib/app/funnelBeacon', { ...require('../src/lib/app/funnelBeacon'), trackFunnel: (stage: string, { src }: { src: string }) => events.push(stage + '/' + src) });
mockModule('../src/services/revenueCat', {
  initRevenueCat: async () => available, isStoreFlowActive: () => purchasesPending,
  isProFromCustomerInfo: () => !!active?.pro,
  getProOffers: async () => { afterOffers(); return plans; },
});
mockModule('@revenuecat/purchases-capacitor', { Purchases: {
  invalidateCustomerInfoCache: async () => { freshReads++; },
  getCustomerInfo: async () => ({ customerInfo: {
    requestDate: new Date(observedAt || Date.now()).toISOString(),
    entitlements: { active, all: expires ? { pro: { expirationDate: expires } } : {} },
  } }),
} });
mockModule('../src/lib/app/annualTrialDefault', { ...require('../src/lib/app/annualTrialDefault'), readAnnualTrialSwitch: async () => true });
mockModule('../src/hooks/useProStatus', { useProStatus: () => ({ isPro: false, ready: true, offers: [] }) });
mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
mockModule('../src/components/app/BlackFridayLine', { BlackFridayLine: () => null });
const { HardGatePaywall, prepareHardGate } = require('../src/components/app/HardGatePaywall') as typeof import('../src/components/app/HardGatePaywall');
const mainPaywall = fromMain('src/components/app/ProPaywall.tsx', beforeGateTrialNotice).ProPaywall;

test('양쪽 실제 관문 HTML 일치 · 체험 자격 및 정가 · 쿠폰/복원/법적 문서', () => {
  const { ProPaywall } = require('../src/components/app/ProPaywall');
  for (const locale of ['ko', 'en', 'ja'] as const) for (const trialDays of [7, null]) {
    const offers = [{ ...priced, trialDays }] as unknown as Parameters<typeof HardGatePaywall>[0]['offers'];
    const props = { locale, offers, annualOn: true, onDone() {} };
    for (const src of ['settings', 'hard_gate', 'hard_gate_all', 'hard_gate_onestock']) {
      const same = { ...props, src, hardGate: src !== 'settings', trialHead: src !== 'settings' };
      const html = renderToStaticMarkup(h(ProPaywall, same));
      const baseline = renderToStaticMarkup(h(mainPaywall, same));
      if (src === 'settings') {
        assert.equal(stripTrustLine(html), baseline);
      } else {
        const notice = gateNotices[locale];
        const expected = trialDays === 7 ? notice.trial : notice.paid;
        assertGateHtml(html, baseline, src === 'hard_gate_onestock' ? expected : notice.trial, expected);
      }
    }
    const original = renderToStaticMarkup(h(HardGatePaywall, props));
    assert.equal(renderToStaticMarkup(h(HardGatePaywall, { ...props, src: 'hard_gate_all' })), original);
    if (locale === 'ko') {
      for (const label of ['₩11,900', '쿠폰 코드 입력', '구매 복원', '이용약관', '개인정보처리방침']) assert.ok(original.includes(label));
      assert.equal(original.includes('7일 무료로 시작'), trialDays === 7);
    }
  }
});

for (const os of ['ios', 'android']) for (const locale of ['ko', 'en', 'ja'] as const) {
  for (const [scenario, monthlyDays, annualDays, notice] of [
    ['모두 체험', 7, 7, 'trial'],
    ['모두 정가', null, 0, 'paid'],
    ['연간만 체험', null, 7, 'trial'],
  ] as const) {
    test(`${os} · ${locale} · ${scenario} 관문 하단 고지`, t => {
      const Capacitor = { isNativePlatform: () => true, getPlatform: () => os };
      Object.assign(globalThis, { window: { Capacitor, location: { hostname: 'app.test' } } });
      t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
      const offers = [
        { ...priced, trialDays: monthlyDays },
        { plan: 'annual', priceString: '₩89,000', pkg: { product: { identifier: 'annual' } }, trialDays: annualDays },
      ] as unknown as Parameters<typeof HardGatePaywall>[0]['offers'];
      const html = renderToStaticMarkup(h(HardGatePaywall, { locale, offers, annualOn: false, onDone() {} }));
      if (scenario === '연간만 체험') {
        // 12/17 신규 관문도 체험 있는 연간을 먼저 고른다(기존 관문 hard_gate_all 과 같은 규칙) — 체험 없는 월간 정가를 먼저 보이지 않는다.
        assert.match(html, /aria-checked="false" data-plan="monthly"/);
        assert.match(html, /aria-checked="true" data-plan="annual"/);
        assert.match(html, /data-trust-line=""/);
        return;
      }
      if (monthlyDays === 7) assert.ok(html.includes(os === 'ios' ? 'App Store' : 'Google Play'));
      const baseline = renderToStaticMarkup(h(mainPaywall, { locale, offers, hardGate: true, src: 'hard_gate',
        trialHead: true, annualTrialDefault: false, onClose() {} }));
      assertGateHtml(html, baseline, gateNotices[locale].trial, gateNotices[locale][notice]);
    });
  }
}

test('기존 관문 퍼널 키 · 구매/복원 결과 · 안드 쿠폰 흐름 출처 전달', async () => {
  const { isFunnelSrc, funnelKeys, FUNNEL_STAGES } = require('../src/lib/app/funnelSchema') as typeof import('../src/lib/app/funnelSchema');
  const src = 'hard_gate_all';
  assert.ok(isFunnelSrc(src));
  for (const stage of FUNNEL_STAGES.filter(s => /^(open$|cta$|buy_|restore_|code_)/.test(s))) {
    assert.notEqual(funnelKeys('fxp', 'day', stage, src, 'android').main, funnelKeys('fxp', 'day', stage, 'hard_gate', 'android').main);
  }
  const { trackFunnelOutcome } = require('../src/lib/app/funnel');
  mockModule('@capacitor/core', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
  events.length = 0;
  trackFunnelOutcome('buy', { ok: false, isPro: false, cancelled: true }, src);
  trackFunnelOutcome('restore', { ok: true, isPro: true }, src);
  assert.equal(await require('../src/lib/app/redeem').openRedeem(src, 'ko'), 'guide');
  const { couponGuide } = require('../src/lib/app/couponGuide');
  assert.equal(couponGuide.getSnapshot().src, src);
  couponGuide.close();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['buy_cancel/hard_gate_all', 'restore_ok/hard_gate_all', 'code_open/hard_gate_all']);
});

test('기존 기기 스토어 재조회 · 만료 전후 · 공유 PRO 경쟁 · 기존 표식 기기의 판정 보존', async t => {
  Object.assign(globalThis, { window: { Capacitor: platform, location: { hostname: 'app.test' } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { storeProSignal } = require('../src/lib/app/gatePaywall');
  const { notifyProPurchased, getProSnapshot } = require('../src/lib/app/proEntitlement');
  const check = async () => (await prepareHardGate(performance.now(), true)).decision;
  const now = Date.now();
  assert.equal(hardGateCohort({ getItem: k => k === ONBOARDED_KEY ? 'accepted' : null, setItem() { assert.fail(); } }, false), 'existing');
  const legacyFacts = { marked: true, on: true, pro: false, sharedPro: false, pending: false, platform: 'ios', offers: 1, iapAvailable: true, elapsed: 0 };
  assert.equal(hardGateDecision({ ...legacyFacts, marked: false }), 'off');
  assert.equal((await prepareHardGate(performance.now())).decision, hardGateDecision(legacyFacts));
  assert.equal(freshReads, 0);
  for (const periodType of ['NORMAL', 'PROMOTIONAL', 'TRIAL']) {
    active = { pro: { periodType } };
    assert.equal(await check(), 'entitled');
  }
  notifyProPurchased(true);
  storeProSignal.mark(now - 1000);
  active = {};
  assert.equal(await check(), 'entitled', '만료 근거 없는 공유 PRO 보호');
  expires = new Date(now - 1).toISOString();
  observedAt = now - 5000;
  assert.equal(await check(), 'entitled', '오래된 고객 정보가 최신 PRO를 해제할 수 없다');
  observedAt = 0;
  assert.equal(await check(), 'gate', '만료 직후 새 무료 응답이 이전 코드/체험 PRO를 대체한다');
  assert.equal(getProSnapshot().isPro, false);
  expires = undefined;
  purchasesPending = true;
  assert.equal(await check(), 'entitled');
  purchasesPending = false;
  afterOffers = () => storeProSignal.mark();
  assert.equal(await check(), 'entitled', '상품 확인 중 도착한 공유 PRO');
  afterOffers = () => {};
  await new Promise(r => setTimeout(r, 2));
  storeProSignal.revoke();
  active = null;
  assert.equal(await check(), 'hg_status');
  active = {};
  plans = [];
  assert.equal(await check(), 'hg_nooffer');
  plans = [priced];
  available = false;
  assert.equal(await check(), 'hg_noiap');
  available = true;
  assert.equal((await prepareHardGate(performance.now() - 8000, true)).decision, 'hg_timeout');
});

function mountAppDom(t: TestContext) {
  // 브라우저나 SDK 없이 React의 실제 effect·재렌더·언마운트를 구동한다.
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  doc.documentElement.classList = { toggle() {}, remove() {} };
  const target = new EventTarget();
  const storage = new Map<string, string>();
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.dispatchEvent = target.dispatchEvent.bind(target);
  doc.visibilityState = 'visible';
  const win = { localStorage: { getItem: (key: string) => storage.get(key) ?? null }, Capacitor: platform, document: doc, HTMLIFrameElement: class {}, location: { hostname: 'app.test' } };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  return { doc, root, container, storage };
}

test('실제 마운트·복귀 · off HTML/판정 보존 · 같은 날 PRO 만료 · 하루 페이월 배타 표시', async t => {
  const { doc, root, container } = mountAppDom(t);
  let now = 1000;
  let on = false;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/app/hard-gate-all');
    return Response.json({ on });
  });
  // 시트 표시는 위에서 실제 HTML로 검증했다. 여기서는 표시된 출처만 기록한다.
  mockModule('../src/components/app/HardGatePaywall', { prepareHardGate, HardGatePaywall({ src, onGateShown }: { src: string; onGateShown: () => void }) {
    useLayoutEffect(onGateShown, [onGateShown]);
    return h('aside', null, src);
  } });
  const { ExistingHardGate } = require('../src/components/app/ExistingHardGate');
  const layout = readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
  assert.match(layout, /!existingGateOn && <DailyPaywallHost \/>/);
  assert.match(layout, /onExistingGateSwitch=\{setExistingGateOn\}/);
  const daily = h('aside', null, 'daily_open');
  const oldContent = h('div', null, 'existing');
  function Launch({ docRoute = false }: { docRoute?: boolean }) {
    const [enabled, setEnabled] = useState(false);
    return h(Fragment, null, !enabled && daily,
      h(ExistingHardGate, { locale: 'ko', documentRoute: docRoute, onSwitch: setEnabled, tierDecision: 'revenuecat' }, oldContent));
  }
  const html = () => Array.from(container.childNodes as ArrayLike<Node>).map(n => n.toString().replace(/ xmlns="[^"]+"/g, '')).join('');
  const render = (tree: ReactNode) => act(async () => { root.render(tree); });
  const resume = () => act(async () => {
    now += 11_000;
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('app:resume'));
  });
  const legacy = renderToStaticMarkup(h(Fragment, null, daily, oldContent));
  const readsBefore = freshReads;
  events.length = 0;
  await render(h(Launch));
  assert.equal(html(), legacy);
  assert.equal(freshReads, readsBefore);
  assert.equal(events.length, 0);
  on = true;
  active = { pro: { periodType: 'TRIAL' } };
  await resume();
  assert.equal(html(), '');
  assert.deepEqual(events, ['hg_all_check/hard_gate_all', 'hg_all_skip/hg_entitled']);
  active = {};
  await resume();
  assert.match(html(), /hard_gate_all/);
  assert.match(html(), /data-hard-gate="existing"/, '시스템 바 보정은 기존 관문에만 적용한다');
  assert.doesNotMatch(html(), /daily_open/);
  assert.equal(events.filter(e => e.startsWith('hg_all_check')).length, 2);
  purchasesPending = true;
  await resume();
  assert.match(html(), /hard_gate_all/, '관문이 연 결제 창이 복귀를 보내도 결제 UI를 보존한다');
  purchasesPending = false;
  await render(h(Launch, { docRoute: true }));
  assert.match(html(), /hidden=/);
  await render(h(Launch));
  assert.doesNotMatch(html(), /hidden=|daily_open/);
  active = { pro: {} };
  await resume();
  assert.equal(html(), '', '이미 열린 관문도 앱 밖에서 얻은 PRO를 복귀 때 확인한다');
  on = false;
  await resume();
  assert.equal(html(), legacy);
});

test('다시 읽는 판정 — PRO 확인과 가격을 함께 시작하고 PRO 면 가격을 버린다', async t => {
  mountAppDom(t);
  const order: string[] = [];
  const { Purchases } = require('@revenuecat/purchases-capacitor');
  const read = Purchases.getCustomerInfo;
  Purchases.getCustomerInfo = async () => { order.push('pro 시작'); await new Promise(r => setTimeout(r, 20)); order.push('pro 끝'); return read(); };
  afterOffers = () => { order.push('가격 시작'); };
  try {
    active = {};
    const gate = await prepareHardGate(performance.now(), true);
    assert.equal(gate.decision, 'gate');
    assert.equal(gate.offers.length, 1);
    assert.ok(order.indexOf('가격 시작') < order.indexOf('pro 끝'), order.join(' → '));
    active = { pro: {} };
    const pro = await prepareHardGate(performance.now(), true);
    assert.equal(pro.decision, 'entitled');
    assert.equal(pro.offers.length, 0);
  } finally { Purchases.getCustomerInfo = read; afterOffers = () => {}; active = {}; }
});

test('지난 실행에서 켜져 있던 기기만 스위치 응답 전에 준비 · 꺼졌으면 띄우지 않고 기억도 지운다', async t => {
  const { root, container, storage } = mountAppDom(t);
  Object.assign(window.localStorage, { setItem: (k: string, v: string) => { storage.set(k, v); }, removeItem: (k: string) => { storage.delete(k); } });
  t.mock.method(performance, 'now', () => 150_000);
  let answer!: (on: boolean) => void;
  t.mock.method(globalThis, 'fetch', (url: string) => url === '/api/app/hard-gate-all'
    ? new Promise(resolve => { answer = on => resolve(Response.json({ on })); }) : Promise.reject(new Error('카드 없음')));
  let prepared = 0;
  mockModule('../src/components/app/HardGatePaywall', {
    prepareHardGate: (...args: Parameters<typeof prepareHardGate>) => { prepared++; return prepareHardGate(...args); },
    HardGatePaywall: ({ src }: { src: string }) => h('aside', null, src),
  });
  const { ExistingHardGate } = require('../src/components/app/ExistingHardGate');
  storage.set('sig-hg-all-on', '1');
  active = {};
  await act(async () => { root.render(h(ExistingHardGate, { locale: 'ko', documentRoute: false, onSwitch() {}, tierDecision: 'revenuecat' }, h('div', null, 'existing'))); });
  assert.equal(prepared, 1, '스위치 응답 전에 이미 시작');
  assert.doesNotMatch(container.toString(), /<aside/, '스위치 확인 전에는 띄우지 않는다');
  await act(async () => { answer(false); });
  assert.doesNotMatch(container.toString(), /<aside/);
  assert.match(container.toString(), /existing/);
  assert.equal(storage.has('sig-hg-all-on'), false);
});

test('판정이 끝나지 못한 까닭 — 등급 확인으로 다시 시작한 것과 사람이 떠난 것을 나눈다', async t => {
  const { root } = mountAppDom(t);
  let clock = 900_000;   // 스위치 읽기는 10초 기억한다 — 앞 시험과 다른 시각
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(globalThis, 'fetch', (url: string) => url === '/api/app/hard-gate-all'
    ? Promise.resolve(Response.json({ on: true })) : Promise.reject(new Error('카드 없음')));
  let finish = () => {};
  mockModule('../src/components/app/HardGatePaywall', { HardGatePaywall: () => null,
    prepareHardGate: () => new Promise(resolve => { finish = () => resolve({ decision: 'gate', offers: [], annualOn: false }); }) });
  const { ExistingHardGate } = require('../src/components/app/ExistingHardGate');
  const onSwitch = () => {};
  const show = (tierDecision: string) => act(async () => { root.render(h(ExistingHardGate, { locale: 'ko', documentRoute: false, onSwitch, tierDecision }, null)); });
  const taken = () => events.splice(0).filter(e => e.startsWith('hg_all_'));
  taken();
  await show('loading');
  const first = finish;
  await show('entitled');
  await act(async () => { first(); });
  assert.deepEqual(taken(), ['hg_all_check/hard_gate_all', 'hg_all_check/hard_gate_all', 'hg_all_diag/hg_same_fg', 'hg_all_skip/hg_entitled', 'hg_all_skip/hg_st_restart']);

  await show('revenuecat');
  clock += 1500;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  clock += 600_000;   // 뒤로 간 채 오래 지나 결론이 나도 떠난 시각으로 센다
  await act(async () => { finish(); });
  assert.deepEqual(taken(), ['hg_all_check/hard_gate_all', 'hg_all_diag/hg_same_fg', 'hg_all_skip/hg_st_leave_1to3']);
});

for (const cohort of ['신규', '기존'] as const) {
  test(cohort + ' 관문 · Stripe pro/elite → entitled · tier 읽기 실패/로그아웃 → 기존 RC 판정', async t => {
    const { root, container, storage } = mountAppDom(t);
    storage.set(ONBOARDED_KEY, 'accepted');
    if (cohort === '신규') storage.set(HARD_GATE_KEY, '1');
    let user: { id: string } | null = { id: 'test-user' };
    let profile = async (): Promise<{ data: { tier: string } | null }> => ({ data: { tier: 'pro' } });
    let authChanged: (event: string, session: { user: typeof user } | null) => void = () => assert.fail();
    t.mock.method(require('../src/lib/supabase/client'), 'createClient', () => ({
      auth: {
        getUser: async () => ({ data: { user } }),
        onAuthStateChange(callback: typeof authChanged) {
          authChanged = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        },
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: profile }) }) }),
    }));
    mockModule('next-intl', { useLocale: () => 'ko' });
    mockModule('../src/i18n/routing', { usePathname: () => '/ko/app-view' });
    mockModule('../src/services/adManager', { adManager: { setBannerSuppressed() {} } });
    mockModule('@capacitor/core', { Capacitor: platform });
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.ok(['/api/app/hard-gate', '/api/app/hard-gate-all'].includes(url));
      return Response.json(url === '/api/app/hard-gate' ? { on: true, delay: 1 } : { on: true });
    });
    // 각 설치의 콜드 스타트에서 스위치 모듈의 직전 캐시보다 시간이 앞서도록 한다.
    t.mock.method(performance, 'now', () => cohort === '신규' ? 200_000 : 300_000);
    let rcChecks = 0;
    const store = require('../src/lib/app/hardGateStore');
    const scheduled = store.prepareScheduledGate;
    t.mock.method(store, 'prepareScheduledGate', (...args: unknown[]) => { rcChecks++; return scheduled(...args); });
    mockModule('../src/components/app/HardGatePaywall', {
      prepareHardGate: (...args: Parameters<typeof prepareHardGate>) => { rcChecks++; return prepareHardGate(...args); },
      HardGatePaywall: ({ src = 'hard_gate' }) => h('aside', null, src),
    });
    const { TierProvider, useTier } = require('../src/contexts/TierContext');
    let confirmedFree: boolean | undefined;
    function TierProbe() {
      confirmedFree = useTier().confirmedFree;
      return null;
    }
    const { AppFirstRunOnboarding } = require('../src/components/app/AppFirstRunOnboarding') as typeof import('../src/components/app/AppFirstRunOnboarding');
    const gate = h(AppFirstRunOnboarding, { onExistingGateSwitch() {} });
    await act(async () => root.render(h(TierProvider)));
    await act(async () => root.render(h(TierProvider, null, gate, h(TierProbe))));
    const view = () => container.toString() as string;
    const skip = () => assert.doesNotMatch(view(), /<aside|role="dialog"|data-hard-gate/);
    skip();
    assert.equal(confirmedFree, false);
    assert.equal(rcChecks, 0, 'pro는 스토어 조회 전에 통과한다');

    async function signal() {
      await act(async () => authChanged(user ? 'SIGNED_IN' : 'SIGNED_OUT', user ? { user } : null));
    }
    profile = async () => ({ data: null, error: { message: 'test read failure' } });
    active = {};
    await signal();
    assert.equal(confirmedFree, false);
    assert.match(view(), /<aside/, '프로필 읽기 실패 + RC 무료 → gate');
    assert.ok(rcChecks > 0);
    profile = async () => ({ data: { tier: 'free' } });
    await signal();
    assert.equal(confirmedFree, true);
    profile = async () => ({ data: { tier: 'elite' } });
    await signal();
    skip();

    let finishOldProfile!: (value: { data: { tier: string } }) => void;
    profile = () => new Promise(resolve => { finishOldProfile = resolve; });
    user = { id: 'other-test-user' };
    await signal();
    assert.doesNotMatch(view(), /<aside/, '계정 변경 후 tier 확인 중에는 시트를 열지 않는다');
    await act(async () => finishOldProfile({ data: { tier: 'pro' } }));
    skip();
    if (cohort === '기존') assert.equal(events.at(-1), 'hg_all_skip/hg_entitled');
    user = { id: 'last-test-user' };
    await signal();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2050)); });
    assert.match(view(), /<aside/, '2초가 지나도 프로필 응답이 없으면 RC 무료 판정을 적용한다');
    user = null;
    await signal();
    await act(async () => finishOldProfile({ data: { tier: 'pro' } }));
    assert.equal(confirmedFree, true);
    assert.match(view(), /<aside/, '로그아웃 뒤 옛 유료 프로필 응답이 도착해도 RC 무료 판정을 유지한다');
  });
}

test('검토 4 비상 관문은 알림 저장소를 기다리지 않고 main과 같은 응답을 준다', async t => {
  mockModule('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 0 }) });
  mockModule('../src/services/gateConfigRead', { readGateKey: async () => 0 });
  t.mock.method(require('@upstash/redis').Redis, 'fromEnv', () => ({ get: () => new Promise(() => {}) }));
  const previous = process.env.UPSTASH_REDIS_REST_URL;
  process.env.UPSTASH_REDIS_REST_URL = 'http://localhost';
  t.after(() => { if (previous === undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL = previous; });
  const lags: number[] = [];
  for (const name of ['hard-gate', 'hard-gate-all']) {
    const path = 'src/app/api/app/' + name + '/route.ts';
    delete require.cache[require.resolve('../' + path)];
    const base = fromMain(path).GET, current = require('../' + path).GET;
    async function measure(get: () => Promise<Response>) {
      const start = performance.now();
      const r = await get();
      return { ms: performance.now() - start, bytes: Buffer.from(await r.arrayBuffer()), headers: [...r.headers], status: r.status };
    }
    const { ms: mainMs, ...expected } = await measure(base);
    const { ms: actualMs, ...actual } = await measure(current);
    assert.deepEqual(actual, expected);
    console.log(name, 'main/r2 ms', Math.round(mainMs), Math.round(actualMs));
    lags.push(actualMs - mainMs);
  }
  assert.ok(lags.every(lag => lag < 100));
});

for (const issue of [2, 3]) test('검토 ' + issue + ' 약속 줄은 현재 등록·새 설정을 확인한다', async t => {
  const { root, container, storage } = mountAppDom(t);
  const counted = { current: false };
  const { TrialReminderLine } = require('../src/components/app/TrialReminderLine');
  const { PUSH_TOKEN_KEY, SIGNAL_SYNC_KEY } = require('../src/lib/app/signalSync');
  let on = true;
  const get = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/app/trial-reminder');
    assert.equal(init?.cache, 'no-store');
    return Response.json({ on });
  });
  t.mock.method(require('../src/lib/native/pushPerm'), 'checkPushPerm', async () => 'granted');
  const render = () => act(async () => root.render(h(TrialReminderLine, { counted, eligible:true, locale:'ko', src:'settings' })));
  const close = () => act(async () => root.render(null));
  const openCopy = ' · 끝나기 2일 전에 알려드려요';
  if (issue === 2) {
    await render(); assert.equal(container.textContent, ''); await close();
    storage.set(PUSH_TOKEN_KEY, 'device');
    await render(); assert.equal(container.textContent, ''); await close();
    storage.set(SIGNAL_SYNC_KEY, JSON.stringify({ h:'h', d:'day', tok:'old' }));
    await render(); assert.equal(container.textContent, ''); await close();
  }
  storage.set(PUSH_TOKEN_KEY, 'device');
  storage.set(SIGNAL_SYNC_KEY, JSON.stringify({ h:'h', d:'day', tok:'device' }));
  await render(); assert.equal(container.textContent, openCopy);
  await close(); on = false; await render();
  assert.equal(container.textContent, '');
  assert.ok(get.mock.callCount() >= 2);
});

test('독립 알림 GET은 매번 원본을 읽고 시간 초과와 읽기 실패를 숨긴다', async t => {
  let read = async (): Promise<unknown> => '1';
  const fromEnv = t.mock.method(require('@upstash/redis').Redis, 'fromEnv', () => ({
    get: (key: string) => { assert.equal(key, 'trial-reminder:on'); return read(); },
  }));
  const { GET } = require('../src/app/api/app/trial-reminder/route');
  async function check(on: boolean) {
    const result = await GET();
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { on });
  }
  await check(true);
  read = async () => 0; await check(false);
  read = async () => { throw Error('offline'); }; await check(false);
  read = () => new Promise(() => {});
  const start = performance.now();
  await check(false);
  assert.ok(performance.now() - start < 1000);
  assert.equal(fromEnv.mock.callCount(), 4);
});

test('열린 페이월의 토큰 회전·권한·상품·언어 및 늦은 GET 응답', async t => {
  const { root, container, doc, storage } = mountAppDom(t);
  window.localStorage.setItem = (key, value) => { storage.set(key, value); };
  const counted = { current: false };
  const { TrialReminderLine } = require('../src/components/app/TrialReminderLine');
  const { saveDevicePushToken, markSignalSynced } = require('../src/lib/app/signalSync');
  let reply = async () => Response.json({ on:true });
  let permission = 'granted';
  t.mock.method(globalThis, 'fetch', () => reply());
  t.mock.method(require('../src/lib/native/pushPerm'), 'checkPushPerm', async () => permission);
  const track = t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', () => {});
  const render = (eligible: boolean, locale: string) => act(async () => root.render(h(TrialReminderLine, { counted, eligible, locale, src:'settings' })));
  const resume = () => act(async () => { doc.dispatchEvent(new Event('app:resume')); });
  await render(true, 'ja');
  await act(async () => { saveDevicePushToken('a'); markSignalSynced([], 'a'); });
  assert.equal(container.textContent, ' · 終了2日前にお知らせします');
  await act(async () => saveDevicePushToken('b'));
  assert.equal(container.textContent, '');
  await act(async () => markSignalSynced([], 'b'));
  await render(true, 'en');
  assert.equal(container.textContent, " · We'll remind you 2 days before it ends");
  assert.equal(track.mock.callCount(), 1);
  // 12/9 r3: the app told the server notifPerm:false; the OS permission comes back in the same session.
  window.localStorage.removeItem = (key) => { storage.delete(key); };
  const { markPushPermOff } = require('../src/lib/app/signalSync');
  await act(async () => markPushPermOff());
  await resume();
  assert.equal(container.textContent, '', 'no promise until the server has notifPerm:true again');
  await act(async () => markSignalSynced([], 'b'));
  await resume();
  assert.equal(container.textContent, " · We'll remind you 2 days before it ends");
  await render(false, 'en'); assert.equal(container.textContent, '');
  for (const os of ['ios', 'android']) {
    t.mock.method(platform, 'getPlatform', () => os);
    for (const p of ['denied','prompt','unknown','granted']) {
      permission = p; await render(true, 'ko'); await resume();
      assert.equal(!!container.textContent, p === 'granted');
    }
  }
  let finish!: (response: Response) => void;
  reply = () => new Promise(resolve => { finish = resolve; });
  await resume(); assert.equal(container.textContent, '');
  reply = async () => { throw Error('offline'); };
  await resume();
  await act(async () => finish(Response.json({ on:true })));
  assert.equal(container.textContent, '');
  reply = () => new Promise(() => {});
  const start = performance.now();
  assert.equal(await require('../src/lib/app/trialReminderConfig').readTrialReminder(), false);
  assert.ok(performance.now() - start < 1500);
});

test('체험 신뢰 문구 3개 언어 · 버튼 바로 위 한 줄 · 조회와 노출 중복 없음', async t => {
  const { root, container, doc, storage } = mountAppDom(t);
  const { ProPaywall } = require('../src/components/app/ProPaywall');
  const { PUSH_TOKEN_KEY, SIGNAL_SYNC_KEY } = require('../src/lib/app/signalSync');
  storage.set(PUSH_TOKEN_KEY, 'device');
  storage.set(SIGNAL_SYNC_KEY, JSON.stringify({ tok: 'device', h: 'h', d: 'day' }));
  const element = doc.createElement.bind(doc);
  doc.createElement = (tag: string) => {
    const node = element(tag);
    Object.assign(node, { addEventListener() {}, removeEventListener() {}, style: {}, dataset: {} });
    return node;
  };
  Object.assign(globalThis, { HTMLElement: class {} });
  t.after(() => { Reflect.deleteProperty(globalThis, 'HTMLElement'); });
  Object.assign(window, { setTimeout: () => 0, clearTimeout() {} });
  let gets = 0, granted = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/api/app/trial-reminder') { gets++; return Response.json({ on: true }); }
    return Response.json({ on: false });
  });
  t.mock.method(require('../src/lib/native/pushPerm'), 'checkPushPerm', async () => granted ? 'granted' : 'denied');
  const track = t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', () => {});
  const render = (locale: string, trialDays: number | null) => act(async () => root.render(h(ProPaywall, {
    locale, offers: [{ ...priced, trialDays }], src: 'settings', onClose() {},
  })));
  const trust = () => Array.from(container.getElementsByTagName('p') as ArrayLike<Element>).filter(el => el.hasAttribute('data-trust-line'));
  for (const [loc, base, full] of [
    ['ko', '오늘은 결제되지 않아요', '오늘은 결제되지 않아요 · 끝나기 2일 전에 알려드려요'],
    ['en', 'No charge today', "No charge today · We'll remind you 2 days before it ends"],
    ['ja', '本日のお支払いなし', '本日のお支払いなし · 終了2日前にお知らせします'],
  ]) {
    granted = false;
    const prior = gets;
    await render(loc, null); assert.equal(trust().length, 0);
    await render(loc, 3); assert.equal(trust()[0].textContent, base);
    assert.equal(gets, prior);
    await render(loc, 7); assert.equal(trust()[0].textContent, base);
    assert.equal(gets, prior + 1);
    granted = true;
    await act(async () => { doc.dispatchEvent(new Event('app:resume')); });
    assert.equal(gets, prior + 2);
    assert.equal(trust().length, 1);
    assert.equal(trust()[0].textContent, full);
    assert.equal(trust()[0].nextSibling?.nodeName, 'button');
    assert.equal(container.textContent.split(full.split(' · ')[1]).length, 2);
  }
  assert.equal(track.mock.calls.filter(c => c.arguments[1]?.remind_line === 1).length, 1);
});

test('기존 관문 표시 신호는 ProPaywall 열림과 같은 시점에 한 번만 전달한다', async t => {
  const { root, doc } = mountAppDom(t);
  const element = doc.createElement.bind(doc);
  doc.createElement = (tag: string) => Object.assign(element(tag), {
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
  });
  Object.assign(globalThis, { HTMLElement: class {} });
  t.after(() => { Reflect.deleteProperty(globalThis, 'HTMLElement'); });
  Object.assign(window, { setTimeout: () => 0, clearTimeout() {} });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ on: false }));
  const { ProPaywall } = require('../src/components/app/ProPaywall');
  const calls: string[] = [];
  const render = (gateVisible: boolean) => act(async () => {
    root.render(h(ProPaywall, {
      hardGate: true, src: 'hard_gate_all', locale: 'ko', offers: [priced], gateVisible,
      onClose() {}, onGateShown() { calls.push('shown'); },
    }));
  });
  events.length = 0;
  await render(false);
  doc.visibilityState = 'hidden';
  await render(true);
  assert.deepEqual(calls, []);
  doc.visibilityState = 'visible';
  await act(async () => { doc.dispatchEvent(new Event('visibilitychange')); });
  await render(true);
  assert.deepEqual(calls, ['shown']);
  assert.equal(events.filter(e => e === 'open/hard_gate_all').length, 1);
});
