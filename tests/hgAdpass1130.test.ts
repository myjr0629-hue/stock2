import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { HARD_GATE_KEY } from '../src/lib/app/hardGate';
import { adPassDay, adPassGranted, completedAdPassAds, confirmReducedRequirement, recordAdPassReward, nextAdPassMidnight, recordGateCancel } from '../src/lib/app/hardGateAdPass';
import { ONBOARDED_KEY } from '../src/lib/app/trialAnnounce';
import { proPurchaseState } from '../src/lib/app/proPurchaseState';

// 이용권의 하루는 기기 시간대다. 아래 고정 시각은 동부 자정 기준이라 기기를 동부에 둔다(다른 시간대는 adPassLocalDay1227).
process.env.TZ = 'America/New_York';

function mockModule(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('독립 Redis GET은 0·누락·오류는 off, 1~3은 지정 편수, 나머지는 2편이다', async () => {
  let value: unknown;
  let ok = true;
  mockModule('../src/services/redisClient', { async getAuthoritativeCache(key: string) {
    assert.equal(key, 'hard-gate:adpass');
    if (value instanceof Error) throw value;
    if (value === 'timeout') return new Promise(() => {});
    return { ok, value };
  } });
  const { GET } = require('../src/app/api/app/hard-gate-adpass/route');
  const cases: [unknown, number][] = [
    [undefined, 0], [null, 0], [0, 0], ['0', 0], [new Error(), 0], ['timeout', 0],
    [1, 1], ['1', 1], [2, 2], ['2', 2], [3, 3], ['3', 3],
    [true, 2], [false, 2], ['true', 2], ['', 2], [-1, 2], [4, 2], [1.5, 2], [{}, 2],
  ];
  for (const [input, required] of cases) {
    value = input;
    const r = await GET();
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-ad-pass-read'), input instanceof Error || input === 'timeout' ? 'failed' : null);
    assert.deepEqual(await r.json(), { required, on: required === 1 });
  }
  ok = false;
  value = 1;
  assert.deepEqual(await (await GET()).json(), { required: 0, on: false });
});

test('동부 기기의 자정은 서머타임 시작일 23시간·종료일 25시간을 따른다', () => {
  assert.equal(nextAdPassMidnight(Date.parse('2026-03-08T05:00:00Z')), Date.parse('2026-03-09T04:00:00Z'));
  assert.equal(nextAdPassMidnight(Date.parse('2026-11-01T04:00:00Z')), Date.parse('2026-11-02T05:00:00Z'));
});

const offers = [{ plan: 'monthly', priceString: '₩100', trialDays: 7, pkg: { packageType: 'MONTHLY', product: { identifier: 'monthly' } } }];
const events: { stage: string; src: string; code?: string }[] = [];
const trackFunnel = (stage: string, opts: { src: string; code?: string }) => events.push({ stage, ...opts });
const cap = { isNativePlatform: () => true, getPlatform: () => 'android' };
let reward: () => Promise<string>;
let calls = 0;
let cancelPurchase: (reason: unknown) => void;
require.extensions['.css'] = m => { m.exports = { link: 'link' }; };
mockModule('@capacitor/core', { Capacitor: cap });
mockModule('next-intl', { useLocale: () => 'ko' });
mockModule('next/navigation', { useRouter: () => ({}) });
mockModule('../src/i18n/routing', { usePathname: () => '/app-view/dash' });
mockModule('../src/components/app/useHardGateTier', { useHardGateTier: () => 'revenuecat' });
mockModule('../src/components/app/onboardingMode', { useOnbMode: () => 'v2' });
mockModule('../src/components/app/BlackFridayLine', { BlackFridayLine: () => null });
mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
mockModule('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
mockModule('../src/lib/app/funnelBeacon', { ...require('../src/lib/app/funnelBeacon'), trackFunnel });
mockModule('../src/lib/app/funnel', { trackFunnel, noteFunnelSrc() {} });
mockModule('../src/lib/app/annualTrialDefault', { ...require('../src/lib/app/annualTrialDefault'), readAnnualTrialSwitch: async () => false });
mockModule('../src/config/iap', { ...require('../src/config/iap'), RC_API_KEY_ANDROID: 'fixture', RC_API_KEY_IOS: 'fixture' });
const revenueCat = { ...require('../src/services/revenueCat'), getProOffers: async () => offers,
  rawProOffers: async () => offers, withTrials: async () => offers };
mockModule('../src/services/revenueCat', revenueCat);
mockModule('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: { invalidateCustomerInfoCache() {},
  async configure() {}, async setLogLevel() {}, async addCustomerInfoUpdateListener() { return null; },
  purchasePackage: () => new Promise((_, reject) => { cancelPurchase = reject; }),
  getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: {}, all: {} } } }) } });
mockModule('../src/services/adManager', { adManager: { setBannerSuppressed() {}, showGateRewarded() { calls++; return reward(); } } });

for (const required of [1, 2, 3] as const) for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock'] as const)
for (const platform of required === 1 ? ['android', 'ios'] : ['android'])
test(`${platform} ${src} ${required}편 실제 호스트·시트·보상·ET 만료·off 복원`, async t => {
  t.mock.method(cap, 'getPlatform', () => platform);
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.dispatchEvent = target.dispatchEvent.bind(target);
  doc.visibilityState = 'visible';
  doc.documentElement.classList = { toggle() {}, remove() {} };
  const element = Object.getPrototypeOf(doc.documentElement);
  element.dataset = {};
  element.style = {};
  element.focus = () => {};
  const values = new Map<string, string>([[ONBOARDED_KEY, 'accepted']]);
  if (src === 'hard_gate') values.set(HARD_GATE_KEY, '1');
  const store = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
  doc.defaultView = { document: doc, localStorage: store, sessionStorage: store, Capacitor: cap, HTMLIFrameElement: class {},
    location: { pathname: '/ko/app-view/dash', hostname: 'app.test' }, setTimeout, clearTimeout };
  Object.assign(globalThis, { document: doc, window: doc.defaultView, HTMLElement: element.constructor, IS_REACT_ACT_ENVIRONMENT: true });
  let now = Date.parse('2026-12-01T04:55:00Z');
  let elapsed = src === 'hard_gate' ? 100_000 : 2_000_000;
  let on = false;
  let failedRead: 'http' | 'source' | null = null;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (failedRead && url === '/api/app/hard-gate-adpass') return failedRead === 'http'
      ? new Response(null, { status: 503 })
      : Response.json({ required: 0, on: false }, { headers: { 'x-ad-pass-read': 'failed' } });
    if (url === '/api/app/hard-gate-adpass') return Response.json({ required: on ? required : 0, on: on && required === 1 });
    assert.ok(url === '/api/app/hard-gate' || url === '/api/app/hard-gate-all');
    return Response.json({ on: true, delay: 1 });
  });
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['document', 'window', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  const { AppFirstRunOnboarding } = require('../src/components/app/AppFirstRunOnboarding') as typeof import('../src/components/app/AppFirstRunOnboarding');
  function SampleSheet() {
    const { useHardGateAdPass } = require('../src/components/app/useHardGateAdPass');
    const { HardGatePaywall } = require('../src/components/app/HardGatePaywall');
    const pass = useHardGateAdPass(true);
    return pass.passed || pass.checkingGrant ? null : h(HardGatePaywall, {
      src, oneStockTicker: 'NVDA', locale: 'ko', offers, annualOn: false, onDone() {}, adPassOffer: pass.offer,
    });
  }
  const app = src === 'hard_gate_onestock' ? h(SampleSheet) : h(AppFirstRunOnboarding, { onExistingGateSwitch() {} });
  const render = () => act(async () => root.render(app));
  const unmount = () => act(async () => root.render(null));
  const resume = () => act(async () => {
    elapsed += 11_000;
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('app:resume'));
  });
  const html = () => container.toString() as string;
  const progressLabel = (n: number) => `광고 보고 오늘 하루 이용 (${n}/${required})`;
  const label = progressLabel(0);
  const button = (name: string) => Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === name);
  function handler(name: string) {
    const el = button(name);
    assert.ok(el, name);
    const props = Object.keys(el).find(k => k.startsWith('__reactProps$'))!;
    return (el as unknown as Record<string, { onClick(): Promise<void> }>)[props].onClick;
  }
  events.length = 0;
  await render();
  const original = html();
  assert.match(original, /data-hard-gate-notice/);
  assert.ok(!button(label));
  on = true;
  await resume();
  await resume();
  assert.equal(html(), original, '첫 실제 노출·중복 복귀의 HTML은 off와 같다');
  if (required === 1) {
    let purchase!: Promise<void>;
    await act(async () => { purchase = handler('7일 무료로 시작')(); });
    assert.equal(revenueCat.isStoreFlowActive(), true);
    assert.equal(proPurchaseState.getSnapshot(), true);
    await resume();
    await act(async () => {
      cancelPurchase(platform === 'android' ? { data: { userCancelled: true } } : { code: '1' });
      await purchase;
    });
    assert.equal(revenueCat.isStoreFlowActive(), false);
    assert.equal(proPurchaseState.getSnapshot(), false);
  } else if (src === 'hard_gate') await act(async () => recordGateCancel());
  else { await unmount(); await render(); }
  assert.ok(button(label));
  assert.equal(button(label)!.hasAttribute('disabled'), false);
  assert.doesNotMatch(html(), /\sinert(?:=|\s|>)/);
  const count = (stage: string) => events.filter(e => e.stage === stage && e.src === src).length;
  assert.equal(count('hg_adpass_show'), 1);
  let startsAtAdLoad = 0;
  reward = async () => { startsAtAdLoad = count('hg_adpass_start'); return 'dismissed'; };
  await act(async () => handler(label)());
  assert.equal(startsAtAdLoad, 1, '광고 호출 전에 시작을 한 번 기록한다');
  assert.match(html(), /data-hard-gate-notice/);
  assert.equal(count('hg_adpass_fail'), 1);
  assert.ok(!button('계속'));
  const before = calls;
  let settle!: (result: string) => void;
  reward = () => new Promise(resolve => { settle = resolve; });
  const tap = handler(label);
  await act(async () => { void tap(); void tap(); });
  assert.equal(calls, before + 1);
  assert.deepEqual(events.at(-1), { stage: 'hg_adpass_fail', src, code: 'blocked_attempt' });
  await act(async () => settle('earned'));
  reward = async () => 'earned';
  for (let completed = 1; completed < required; completed++) {
    assert.equal(adPassGranted(adPassDay()), false);
    assert.equal(count('hg_adpass_ad'), completed);
    assert.equal(count('hg_adpass_ok'), 0);
    assert.ok(button(progressLabel(completed)));
    await unmount(); await render();
    await act(async () => handler(progressLabel(completed))());
  }
  assert.equal(count('hg_adpass_ad'), required);
  assert.equal(count('hg_adpass_ok'), 1);
  assert.equal(count('hg_adpass_start'), required + 1);
  assert.equal(adPassGranted(adPassDay()), true);
  assert.equal(recordAdPassReward({ day: adPassDay(), required }, src), 'failed');
  assert.doesNotMatch(html(), /data-hard-gate/);
  await unmount(); await render();
  assert.doesNotMatch(html(), /data-hard-gate/);
  for (const failure of ['http', 'source'] as const) {
    failedRead = failure; await resume();
    assert.doesNotMatch(html(), /data-hard-gate/, '이용권이 있으면 설정 읽기 실패를 명시적 off로 간주하지 않는다');
  }
  failedRead = null;
  on = false; await resume();
  assert.equal(html(), original, '당일 보상 기기도 스위치 off면 기존 관문 HTML');
  on = true; await resume();
  assert.doesNotMatch(html(), /data-hard-gate/);
  now = Date.parse('2026-12-01T05:00:00Z');
  await resume();
  await act(async () => { await new Promise(r => setImmediate(r)); });
  if (src !== 'hard_gate_onestock') assert.match(html(), /<div data-gate-value=""><p>지난번에는 광고를 보고 PRO를 하루 쓰셨습니다\.<\/p>/);
  assert.equal(html().replace(/<div data-gate-value="">.*?<\/div>/, ''), original, '다음 날은 광고 이용 경험 카드 한 장만 다르다');
  assert.equal(adPassGranted(adPassDay()), false);

  // 스위치 off 뒤 도착한 광고 콜백은 보상을 주지 않는다.
  await act(async () => recordGateCancel());
  reward = () => new Promise(resolve => { settle = resolve; });
  await act(async () => { void handler(label)(); });
  on = false;
  await resume();
  await act(async () => settle('earned'));
  assert.equal(adPassGranted(adPassDay()), false, '꺼진 뒤 도착한 보상은 무효');
  assert.equal(count('hg_adpass_fail'), 3);
  on = true;
  await resume();
  for (let completed = 0; completed < required; completed++) {
    const currentLabel = progressLabel(completed);
    const gateBeforeAd = html();
    const failures = count('hg_adpass_fail');
    reward = async () => 'unavailable';
    await act(async () => handler(currentLabel)());
    assert.equal(html(), gateBeforeAd, '미공급 즉시 대체 창 없이 같은 관문과 버튼으로 복귀한다');
    assert.equal(count('hg_adpass_fail'), failures + 1);
    assert.deepEqual(events.at(-1), { stage: 'hg_adpass_fail', src, code: 'unavailable' });
    assert.equal(completedAdPassAds(adPassDay()), completed);
    assert.equal(adPassGranted(adPassDay()), false);
    assert.equal(count('hg_adpass_ad'), required + completed);
    assert.equal(count('hg_adpass_ok'), 1);
    await unmount(); await render();
    assert.equal(count('hg_adpass_fail'), failures + 1, '재진입해도 실패 중복 집계 없음');
    reward = async () => 'earned';
    await act(async () => handler(currentLabel)());
  }
  assert.equal(count('hg_adpass_ad'), 2 * required);
  assert.doesNotMatch(html(), /data-hard-gate/);
  assert.equal(count('hg_adpass_ok'), 2);
  if (required > 1) {
    now += 86_400_000; await resume();
    await act(async () => recordGateCancel());
    reward = async () => 'earned';
    await act(async () => handler(label)());
    assert.ok(button(progressLabel(1)));
    reward = () => new Promise(resolve => { settle = resolve; });
    await act(async () => { void handler(progressLabel(1))(); });
    now += 86_400_000;
    await act(async () => settle('earned'));
    await resume();
    await act(async () => recordGateCancel());
    assert.ok(button(label), 'ET 자정을 넘긴 진행과 전날 시작한 광고의 늦은 보상은 이월하지 않는다');
    assert.equal(count('hg_adpass_ad'), 2 * required + 1);
    assert.equal(count('hg_adpass_ok'), 2);
  }
  assert.equal(values.has('signum_ad_unlock'), false);
  assert.equal(values.has('signum_ad_unlock_scoped'), false);
  if (required === 1 && platform === 'android') {
    now += 86_400_000;
    await resume();
    await act(async () => recordGateCancel());
    const press = handler(label);
    const starts = count('hg_adpass_start');
    const ads = calls;
    const blocked = async (code: string) => {
      const failures = count('hg_adpass_fail');
      await act(async () => press());
      assert.equal(count('hg_adpass_fail'), failures + 1);
      assert.deepEqual(events.filter(e => e.stage !== 'first_act').at(-1), { stage: 'hg_adpass_fail', src, code });
    };
    const pending = t.mock.method(proPurchaseState, 'getSnapshot', () => true);
    await blocked('blocked_pending');
    pending.mock.restore();
    const storeFlow = t.mock.method(revenueCat, 'isStoreFlowActive', () => true);
    await blocked('blocked_store_flow');
    storeFlow.mock.restore();
    values.set('signumhq.app.hardGate.adPass.granted', adPassDay());
    await blocked('blocked_offer');
    now += 86_400_000;
    await blocked('blocked_day');
    assert.equal(count('hg_adpass_start'), starts);
    assert.equal(calls, ads);
  }
});

test('당일 필요 편수가 내려가면 마지막 보상의 출처로 한 번 확정하고 기존 이용권은 보존한다', t => {
  const saved = new Map<string, string>();
  Object.assign(globalThis, { window: { localStorage: {
    getItem: (key: string) => saved.get(key) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
  } }, document: new EventTarget() });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document'); });
  const day = adPassDay();
  assert.equal(recordAdPassReward({ day, required: 3 }, 'hard_gate'), 'progress');
  assert.equal(recordAdPassReward({ day, required: 3 }, 'hard_gate_all'), 'progress');
  assert.equal(confirmReducedRequirement({ day, required: 2 }), 'hard_gate_all');
  assert.equal(confirmReducedRequirement({ day, required: 1 }), null);
  assert.equal(adPassGranted(day), true);
  saved.clear();
  saved.set('signumhq.app.hardGate.adPass.granted', day);
  assert.equal(recordAdPassReward({ day, required: 3 }, 'hard_gate'), 'failed');
  assert.equal(adPassGranted(day), true);
});

test('실제 광고 세션은 네이티브 보상 콜백만 인정하고 일반 광고 휴식 키를 쓰지 않는다', async t => {
  const events = new Map<string, (data?: unknown) => void>();
  let shown = 0;
  let rejectShow = false;
  mockModule('@capacitor-community/admob', { AdMob: {
    async addListener(name: string, fn: (data?: unknown) => void) {
      events.set(name, fn);
      return { async remove() { events.delete(name); } };
    },
    async showRewardVideoAd() { shown++; if (rejectShow) throw Error('no fill'); },
  } });
  delete require.cache[require.resolve('../src/services/adManager')];
  const { adManager } = require('../src/services/adManager');
  const writes: string[] = [];
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: (key: string) => writes.push(key) } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'localStorage'); clearTimeout(adManager.rewardedRetry); });
  Object.assign(adManager, { proActive: false, proKnown: true, initialized: true, prepareNextAd: async () => {} });
  for (const earned of [false, true]) {
    adManager.rewardedLoaded = true;
    const result = adManager.showGateRewarded();
    await new Promise(r => setImmediate(r));
    assert.equal(await adManager.showGateRewarded(), 'busy');
    events.get('onRewardedVideoAdShowed')!();
    if (earned) events.get('onRewardedVideoAdReward')!({ type: 'access', amount: 1 });
    events.get('onRewardedVideoAdDismissed')!();
    assert.equal(await result, earned ? 'earned' : 'dismissed');
  }
  rejectShow = true;
  adManager.rewardedLoaded = true;
  assert.equal(await adManager.showGateRewarded(), 'unavailable');
  assert.equal(shown, 3);
  assert.deepEqual(writes, ['signum_ad_stats']);
});

test('실제 스토어 취소만 당일 자격, TRIAL 구매만 두 출처의 체험 시작', async t => {
  mockModule('../src/config/iap', { ...require('../src/config/iap'), IAP_LIVE: true, RC_API_KEY_ANDROID: 'fixture' });
  let outcome = 'error';
  const product = { identifier: 'monthly' };
  const pkg = { packageType: 'MONTHLY', product };
  const values = new Map<string, string>();
  Object.assign(globalThis, { window: { Capacitor: cap, localStorage: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (k: string, v: string) => values.set(k, v),
  } }, document: new EventTarget() });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document'); });
  mockModule('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: {
    async configure() {}, async setLogLevel() {},
    async purchasePackage() {
      if (outcome === 'error') throw { code: '11' };
      if (outcome === 'cancel') throw { userCancelled: true };
      return { customerInfo: { entitlements: { active: { pro: { isActive: true, store: 'PLAY_STORE', periodType: outcome,
        ownershipType: 'PURCHASED', productIdentifier: 'monthly', latestPurchaseDate: new Date().toISOString() } } } } };
    },
  } });
  delete require.cache[require.resolve('../src/services/revenueCat')];
  const { purchasePro } = require('../src/services/revenueCat');
  const { canOfferAdPass } = require('../src/lib/app/hardGateAdPass');
  events.length = 0;
  await purchasePro('monthly', pkg, 'hard_gate');
  assert.equal(canOfferAdPass(adPassDay()), false);
  outcome = 'cancel'; await purchasePro('monthly', pkg, 'hard_gate_all');
  assert.equal(canOfferAdPass(adPassDay()), true);
  for (outcome of ['TRIAL', 'NORMAL']) for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock']) {
    await purchasePro('monthly', pkg, src);
  }
  await new Promise(r => setImmediate(r));
  assert.deepEqual(events.filter(e => e.stage === 'hg_trial_start').map(e => e.src), ['hard_gate', 'hard_gate_all', 'hard_gate_onestock']);
});

test('mkt-funnel 실제 출력 · 출처·플랫폼별 광고 완료와 체험 시작 · 신규 관문 건너뜀과 꺼짐', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const lines: string[] = [];
  const stages = ['hg_adpass_show', 'hg_adpass_start', 'hg_adpass_ad', 'hg_adpass_ok', 'hg_adpass_fail', 'hg_trial_start'];
  const reasons = ['hg_ent_pro', 'hg_ent_shared', 'hg_ent_pending', 'hg_off_mark', 'hg_off_switch', 'hg_off_plat'];
  const source = readFileSync('scripts/mkt-funnel.js', 'utf8');
  await runInNewContext(source + '\nproxyKey = () => ""; main()', {
    module: { exports: {} }, __dirname: 'scripts', AbortSignal,
    process: { argv: ['node', 'mkt-funnel', '1'] },
    require: (name: string) => name === 'path' ? require('node:path') : { readFileSync: () => '' },
    console: { log: (line: string) => lines.push(line) },
    fetch: async (url: string) => {
      const keys = new URL(url).searchParams.get('keys')!.split(',');
      return { ok: true, json: async () => ({ results: keys.map(k => {
        const [, stage, src, platform] = k.split(':');
        if (['open', 'trial_default_annual', 'trial_default_monthly'].includes(stage)) {
          if (src !== 'hard_gate_all') return 99;
          return stage === 'open' ? 10 : stage === 'trial_default_annual' ? 2 : platform === 'ios' ? 3 : 1;
        }
        if (stage === 'c') return { 'hg_adpass_fail|android|blocked_pending': 4, 'hg_adpass_fail|ios|unavailable': 2, 'buy_err|ios|rc11': 7 };
        if (stage === 'v') return { 'hg_adpass_fail|android|1.2': 6 };
        if (stage === 'fr_judge' && ['hg_cfg_fail', 'hg_cfg_retry_ok', 'hg_cfg_cached'].includes(src)) {
          return platform === 'ios' ? { hg_cfg_fail: 8, hg_cfg_retry_ok: 5, hg_cfg_cached: 2 }[src] : null;
        }
        if (stage === 'fr_judge' && platform === 'ios' && src.startsWith('hg_cfg_')) {
          return { hg_cfg_gate_timeout: 2, hg_cfg_gate_503: 3, hg_cfg_gate_other: 1, hg_cfg_stock_timeout: 1, hg_cfg_stock_503: 1 }[src];
        }
        if (stage === 'fr_judge' && src === 'hg_nr_tier' && platform === 'ios') return 3;
        if (stage === 'fr_judge' && src === 'hg_nr_stale' && platform === 'android') return 1;
        if (stage === 'fr_judge' && reasons.includes(src)) {
          return reasons.indexOf(src) + (platform === 'ios' ? 1 : platform === 'android' ? 11 : 21);
        }
        const index = stages.indexOf(stage);
        if (index < 0) return null;
        const group = (src === 'hard_gate_all' ? 20 : src === 'hard_gate_onestock' ? 40 : 0) + (platform === 'android' ? 10 : 0);
        return group + 6 - index;
      }) }) };
    },
  });
  assert.deepEqual(lines.filter(l => l.startsWith('체험 기본 선택/열림')), ['체험 기본 선택/열림  ios 5/10 · android 3/10']);
  assert.deepEqual(lines.filter(l => l.includes('설정 읽기(회차당 각 1회)')), [
    '     설정 읽기(회차당 각 1회)  첫 읽기 실패 8 · 재시도 성공 5 · 24시간 내 저장값 사용 2',
    '     설정 읽기(회차당 각 1회)  첫 읽기 실패 0 · 재시도 성공 0 · 24시간 내 저장값 사용 0',
  ]);
  assert.ok(lines.includes('     첫 실패(시간 초과/503/기타)  관문 2/3/1 · 종목 1/1/0'));
  const unopened = lines.filter(l => l.includes('도달 뒤 미열림 사유'));
  assert.equal(unopened.length, 2);
  assert.match(unopened[0], /등급 대기 3 .*회차 교체 0/);
  assert.match(unopened[1], /등급 대기 0 .*회차 교체 1/);
  const skips = lines.filter(l => l.includes('PRO로 건너뜀'));
  assert.equal(skips.length, 2);
  assert.ok(skips[0].startsWith('ios ') && skips[0].endsWith('PRO로 건너뜀(본인/공유/결제 중) 1/2/3 · 꺼짐(표식/스위치/플랫폼) 4/5/6'));
  assert.ok(skips[1].startsWith('android ') && skips[1].endsWith('PRO로 건너뜀(본인/공유/결제 중) 11/12/13 · 꺼짐(표식/스위치/플랫폼) 14/15/16'));
  assert.ok(lines.includes('web  꺼짐(플랫폼) 26'));
  const rows = lines.filter(l => l.includes('광고 하루 이용 보임→시작'));
  assert.deepEqual(rows, [0, 10, 40, 50, 20, 30].map(n =>
    `     광고 하루 이용 보임→시작 ${n + 6}→${n + 5} · 광고 편 완료 ${n + 4} · 하루 이용 확정 ${n + 3} · 실패 ${n + 2} ‖ 이 관문 전체의 체험 시작(광고와 무관) ${n + 1}`));
  assert.deepEqual(lines.filter(l => l.startsWith('광고 하루 이용 실패 코드')), [
    '광고 하루 이용 실패 코드 (신규·기존 합계)  android/blocked_pending 4 · ios/unavailable 2',
  ]);
});

test('미공급·차단 사유는 비콘과 수집기를 거쳐 관문 실패의 코드별 합계에 남는다', async t => {
  const { NextRequest, NextResponse } = require('next/server');
  const cache = new Map<string, unknown>();
  let collect!: () => Promise<void>;
  mockModule('next/server', { NextResponse, after: (fn: typeof collect) => { collect = fn; } });
  mockModule('../src/services/redisClient', {
    getFromCache: (key: string) => cache.get(key),
    setInCache: (key: string, value: unknown) => cache.set(key, value),
  });
  const { POST } = require('../src/app/api/funnel-hit/route');
  delete require.cache[require.resolve('../src/lib/app/funnelBeacon')];
  const { trackFunnel } = require('../src/lib/app/funnelBeacon');
  Object.assign(globalThis, { window: {} });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { requests.push(url); return new Response(); });
  for (const code of ['unavailable', 'blocked_attempt', 'blocked_ineligible', 'blocked_day', 'blocked_offer', 'blocked_pending', 'blocked_store_flow']) {
    trackFunnel('hg_adpass_fail', { src: 'hard_gate', code });
    await new Promise(r => setImmediate(r));
    assert.equal(requests.length, 1);
    const req = new NextRequest(new URL(requests.shift()!, 'http://localhost'));
    assert.equal(req.nextUrl.searchParams.get('c'), code);
    assert.equal((await POST(req)).status, 204);
    await collect();
    const codeEntry = [...cache].find(([key]) => key.includes(':c:'));
    assert.equal((codeEntry?.[1] as Record<string, number>)[`hg_adpass_fail|web|${code}`], 1);
    assert.equal(require('../src/lib/app/funnelSchema').normalizeCode(code, 'buy_err'), 'x');
  }
});
