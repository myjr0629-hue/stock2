import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRO_MONTHLY_PRODUCT_ID as monthly } from '../src/config/iap';
import { codeuserWeekNotice } from '../src/lib/app/trialExpired';
import { pickCodeuserWeek } from '../src/lib/app/expiredOffer';
import { trialExpiredNotice } from '../src/lib/app/trialExpired';

const day = 86400_000, now = Date.now();
const customer = (age: number, overrides = {}) => {
  const start = new Date(now - age - 30 * day).toISOString();
  const pro = { productIdentifier: monthly, periodType: 'TRIAL', isActive: false, isSandbox: false,
    willRenew: false, ownershipType: 'PURCHASED', store: 'APP_STORE', originalPurchaseDate: start,
    latestPurchaseDate: start, expirationDate: new Date(now - age).toISOString(), ...overrides };
  return { entitlements: { all: { pro }, active: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [monthly], nonSubscriptionTransactions: [] } as any;
};
test('14일 기본값과 120일 경계, 기기 1회 및 제외 이력', () => {
  const info = customer(120 * day);
  assert.equal(trialExpiredNotice(info, 'ios', now, null), null);
  const end = codeuserWeekNotice(info, 'ios', now, null);
  assert.ok(end);
  assert.equal(codeuserWeekNotice(info, 'ios', now, end.mark), null);
  for (const bad of [customer(120 * day + 1), ...[{ isActive: true }, { isSandbox: true }, { willRenew: true },
    { ownershipType: 'FAMILY_SHARED' }, { billingIssueDetectedAt: 'detected' }].map(v => customer(day, v)),
    { ...info, nonSubscriptionTransactions: [{}] }, { ...info, activeSubscriptions: [monthly] }]) {
    assert.equal(codeuserWeekNotice(bad, 'ios', now, null), null);
  }
});
test('정확한 무료 주간 단계와 월간 갱신가만 허용', () => {
  const product = { identifier: monthly, price: 10, priceString: 'STORE-M', currencyCode: 'USD' };
  const discount = { identifier: 'codeuser_free_1w', price: 0, priceString: 'STORE-0', periodUnit: 'WEEK', periodNumberOfUnits: 1, cycles: 1 };
  const ios = (d: object) => pickCodeuserWeek({ product: { ...product, discounts: [{ ...discount, ...d }] } } as any, 'ios');
  assert.equal(ios({})?.regularPriceString, 'STORE-M');
  for (const d of [{ cycles: 2 }, { price: 1 }, { identifier: 'other' }, { periodUnit: 'MONTH' }]) assert.equal(ios(d), null);
  const phase = (unit: string, value: number, amountMicros: number, recurrenceMode: number) => ({
    billingPeriod: { unit, value }, billingCycleCount: 1, recurrenceMode, price: { amountMicros, formatted: amountMicros ? 'STORE-M' : 'STORE-0', currencyCode: 'USD' } });
  const opt = { id: 'monthly:codeuser-free-1w', tags: ['rc-ignore-offer'], isBasePlan: false, pricingPhases: [phase('DAY',7,0,2), phase('MONTH',1,10e6,1)] };
  const play = (subscriptionOptions: object[]) => pickCodeuserWeek({ product: { ...product, subscriptionOptions } } as any, 'android');
  assert.equal(play([opt])?.regularPriceString, 'STORE-M');
  for (const options of [[], [{ ...opt, tags: [] }], [{ ...opt, pricingPhases: [phase('DAY',5,0,2), opt.pricingPhases[1]] }]]) assert.equal(play(options), null);
});

test('꺼짐·읽기 실패·서명 거절·Play 미등록과 결제 결과 계측', async () => {
  const stub = (name: string, exports: unknown) => {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports } as any;
  };
  const config = require('../src/config/iap');
  stub('../src/config/iap', { ...config, IAP_LIVE: true, RC_API_KEY_IOS: 'offline' });
  Object.assign(globalThis, { window: {}, document: { visibilityState: 'visible' } });
  let platform = 'ios', signed = true, flag: unknown = true, fail = false, regular = 0;
  let signCalls = 0, checkouts = 0, outcome = 'success';
  const product = { identifier: monthly, price: 10, priceString: 'STORE-M', currencyCode: 'USD', discounts: [{
    identifier: 'codeuser_free_1w', price: 0, priceString: 'STORE-0', cycles: 1, periodUnit: 'WEEK', periodNumberOfUnits: 1,
  }] };
  stub('@capacitor/core', { Capacitor: { getPlatform: () => platform, isNativePlatform: () => true } });
  stub('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: {
    configure() {}, async setLogLevel() {}, async getOfferings() { return { current: { availablePackages: [{ packageType: 'MONTHLY', product }] } }; },
    async getPromotionalOffer() { signCalls++; if (!signed) throw Error(); return { identifier: 'codeuser_free_1w' }; },
    async purchasePackage() { regular++; },
    async purchaseDiscountedPackage({ discount }: any) { assert.equal(discount.identifier, 'codeuser_free_1w'); checkouts++;
      if (outcome !== 'success') throw { userCancelled: outcome === 'cancel' };
      return { customerInfo: { entitlements: { active: { pro: {} } } } };
    },
  } });
  global.fetch = async (url) => { assert.equal(url, '/api/app/codeuser-week'); if (fail) throw Error(); return Response.json({ on: flag }); };
  const info = customer(30 * day);
  stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async () => ({ platform, customerInfo: info }) });
  const hits: string[] = [];
  stub('../src/lib/app/funnel', { trackFunnel: (stage: string, event: any) => { assert.equal(event.src, 'codeuser_week'); hits.push(stage); } });
  delete require.cache[require.resolve('../src/services/revenueCat')];
  delete require.cache[require.resolve('../src/services/codeuserWeek')];
  const { resolveCodeuserWeek } = require('../src/services/codeuserWeek');
  const { purchaseExpiredOffer } = require('../src/services/revenueCat');
  const { buyPriceOffer } = require('../src/services/priceOffer');
  for (flag of [false, null, '1']) assert.equal(await resolveCodeuserWeek('ios'), null);
  flag = true; fail = true; assert.equal(await resolveCodeuserWeek('ios'), null); assert.equal(signCalls, 0);
  fail = false; signed = false; assert.equal(await resolveCodeuserWeek('ios'), null);
  platform = 'android'; assert.equal(await resolveCodeuserWeek('android'), null);
  platform = 'ios'; signed = true;
  assert.ok(await require('../src/services/revenueCat').loadCodeuserWeekOffer());
  const prepared = { offer: await resolveCodeuserWeek('ios'), key: codeuserWeekNotice(info, platform, now, null)!.period };
  assert.ok(prepared.offer, '서명과 올바른 월간 패키지 확인');
  for (outcome of ['success', 'cancel', 'error']) {
    hits.length = 0;
    await buyPriceOffer(prepared, 'codeuser_week', purchaseExpiredOffer, () => true);
    assert.deepEqual(hits, ['price_offer_tap', 'price_offer_' + outcome]);
  }
  signed = false; hits.length = 0;
  await buyPriceOffer(prepared, 'codeuser_week', purchaseExpiredOffer, () => true);
  assert.deepEqual(hits, ['price_offer_tap', 'price_offer_error']);
  assert.equal(checkouts, 3); assert.equal(regular, 0);
});

test('한·영·일 만료 페이월 HTML은 꺼짐에서 main과 동일, 켜짐은 스토어 갱신가와 해지 고지', () => {
  const stub = (name: string, exports: unknown) => {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports } as any;
  };
  require.extensions['.css'] = m => { m.exports = {}; };
  stub('next/navigation', { useRouter: () => ({}) });
  stub('../src/hooks/useProStatus', { useProStatus: () => ({ isPro: false, ready: true, offers: [] }) });
  stub('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
  stub('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
  stub('../src/components/app/TrialReminderLine', { TrialReminderLine: () => null });
  const { createElement } = require('react'), { renderToStaticMarkup } = require('react-dom/server');
  const { ProPaywall } = require('../src/components/app/ProPaywall');
  const main = require('./helpers/fromMain').fromMain('src/components/app/ProPaywall.tsx', 'c9b6f3a5f').ProPaywall;
  const pkg = { product: { identifier: monthly, price: 10, currencyCode: 'USD' } };
  const old = { platform: 'ios', pkg, pct: 50, priceString: 'STORE-D', regularPriceString: 'STORE-M' };
  const offers = [{ plan: 'monthly', pkg, price: 10, priceString: 'STORE-M', currencyCode: 'USD' }];
  for (const [locale, name, renew, cancel] of [['ko','7일 더 무료로 계속','자동 갱신','해지'], ['ja','さらに7日間無料で続ける','自動更新','解約'], ['en','7 more days','renews automatically','Cancel anytime']]) {
    const context = require('../src/lib/app/trialExpired').trialExpiredContext(locale, {
      expiresAt: now - day, usageDays: 5, watchCount: 4, score: null,
    });
    const props = { locale, context, src: 'trial_expired', offers, onClose() {} };
    const render = (comp: any, p: any) => renderToStaticMarkup(createElement(comp, p));
    for (const discountOffer of [null, old]) assert.equal(render(ProPaywall, { ...props, discountOffer }), render(main, { ...props, discountOffer }));
    const settings = { ko:'기기의 구독 관리', en:'device’s subscription settings', ja:'端末の定期購読設定' }[locale]!;
    for (const platform of ['android', 'ios']) {
      const week = render(ProPaywall, { ...props, offers: [], context: { ...context, weekPeriod:'p' },
        discountOffer: { ...old, platform, kind:'codeuser_week', pct:null, priceString:'STORE-0' } });
      for (const part of [name, renew, cancel, 'STORE-M', 'STORE-0', 'data-offer="codeuser_week"']) assert.ok(week.includes(part), part);
      assert.ok(!week.includes('STORE-D'));
      const card = week.match(/<button[^>]+data-offer="codeuser_week"[^>]*>(.*?)<\/button>/s)?.[1];
      const fine = week.match(/<p[^>]*>([^<]*STORE-M[^<]*)<\/p>/)?.[1];
      for (const line of [card, fine]) {
        for (const term of [settings, renew, cancel, 'STORE-M']) assert.ok(line?.includes(term), locale + ' ' + term);
      }
    }
  }
});

test('공개 GET은 Upstash 숫자·문자 1만 켜고 누락·오류는 꺼짐', async () => {
  let value: unknown;
  const id = require.resolve('@upstash/redis');
  require.cache[id] = { id, filename: id, loaded: true, exports: { Redis: { fromEnv: () => ({
    get: async (key: string) => { assert.equal(key, 'codeuser-week:on'); if (value instanceof Error) throw value; return value; },
  }) } } } as any;
  const { GET } = require('../src/app/api/app/codeuser-week/route');
  for (value of [null, 0, true, 'yes', Error(), 1, '1']) {
    const res = await GET();
    assert.deepEqual(await res.json(), { on: value === 1 || value === '1' });
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

function loadComponent(file: string, deps: (name: string) => unknown, extra = '') {
  const ts = require('typescript');
  const source = require('node:fs').readFileSync('src/components/app/' + file + '.tsx', 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX } }).outputText;
  const mod: any = {};
  require('node:vm').runInThisContext('(function(exports, require){' + js + '\n' + extra + '})')(mod, deps);
  return mod;
}

function noticeHarness() {
  const effects: Function[] = [], shown: any[] = [];
  const offer = { kind:'codeuser_week', platform:'ios' };
  let initial = customer(40*day), fresh = initial, platform = 'ios', available: unknown = null;
  let lookups = 0, legacyLoads = 0;
  const events = new Map<string, Function>();
  const values = new Map<string,string>();
  const storage = { getItem:(key:string) => values.get(key) ?? null };
  Object.assign(globalThis, { localStorage:storage, sessionStorage:storage, window:{localStorage:storage, setTimeout, clearTimeout},
    document:{visibilityState:'visible', querySelector:() => null, addEventListener:(key:string, fn:Function) => events.set(key, fn), removeEventListener(){}}, location:{search:''} });
  const deps = (name:string) => {
    if (name === 'react') return { useState:(init: any) => [typeof init === 'function' ? init() : init, (v:unknown) => shown.push(v)], useRef:(current:unknown) => ({current}),
      useEffect:(f:Function) => effects.push(f), useCallback:(fn:Function) => fn };
    if (name === 'next/dynamic') return {default:() => () => null};
    if (name === '@capacitor/app') return {App:{addListener:async () => ({remove(){}})}};
    if (name.endsWith('/services/trialRenewalOff')) return { beginTrialRenewalOffEntry(){}, refreshTrialRenewalOffOnResume(){},
      loadFreshTrialRenewalOff:async () => ({platform, customerInfo:initial}),
      verifyTrialRenewalOff:() => ({result:Promise.resolve({platform,customerInfo:fresh}), release(){}}) };
    if (name.endsWith('/services/codeuserWeek')) return {resolveCodeuserWeek:async () => { lookups++; return available; }};
    if (name.endsWith('/services/revenueCat')) return {loadExpiredOffer:async () => { legacyLoads++; return {pct:50}; }};
    if (name.endsWith('/services/priceOffer')) return {returningPriceOffer:async () => null};
    if (name.endsWith('/trialPushReport')) return {reportTrialPush(){}};
    if (name === 'react/jsx-runtime' || name.startsWith('@/lib/app/')) return require(name);
    return {};
  };
  const mod = loadComponent('TrialRenewalOffNotice', deps, 'exports.paywall = TrialExpiredPaywall;');
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let cleanup: Function;
  return {
    values, offer, setOffer(v:unknown) { available = v; }, get lookups() { return lookups; },
    setCustomer(age:number, os = 'ios') { platform = os; initial = fresh = customer(age*day, {store: os === 'ios' ? 'APP_STORE' : 'PLAY_STORE'}); },
    invalidate() { fresh = {...initial, nonSubscriptionTransactions:[{}]}; },
    async mount(priceOnly = false) {
      shown.length = 0;
      mod.TrialRenewalOffNotice({locale:'ko', priceOnly});
      cleanup = effects.shift()!();
      await tick();
      return shown[0];
    },
    unmount() { cleanup(); },
    async resume() {
      for (const state of ['hidden','visible']) {
        Object.assign(document, { visibilityState:state });
        events.get('visibilitychange')!();
      }
      events.get('app:resume')!();
      await tick();
    },
    async loadCard(notice:any) {
      shown.length = 0;
      mod.paywall({notice, locale:'ko', onClose(){}});
      const stop = effects.shift()!();
      await tick();
      stop?.();
      effects.length = 0;
      return {loads:legacyLoads, card:shown[0]?.(undefined)};
    },
  };
}

test('만료 4일 iOS 서명 실패와 Play 옵션 누락 뒤 기존 할인 카드를 로드한다', async () => {
  for (const os of ['ios', 'android']) {
    const h = noticeHarness();
    h.setCustomer(4, os);
    const notice = await h.mount();
    assert.deepEqual(await h.loadCard(notice), {loads:1, card:{pct:50}});
    h.unmount();
  }
});

test('대시보드에서 새 자격을 확인하고 같은 기간 중복과 당일 일일·웜 노출을 막는다', async () => {
  const h = noticeHarness();
  h.setOffer(h.offer);
  const view = await h.mount();
  const { gatePaywallSlot } = require('../src/lib/app/gatePaywall');
  assert.equal(view.weekOffer, h.offer);
  assert.equal(gatePaywallSlot.busy(), true);
  h.unmount();
  assert.equal(gatePaywallSlot.busy(), false);
  for (const [key, mark] of [
    [require('../src/lib/app/trialExpired').TRIAL_EXPIRED_STORAGE_KEY, view.mark],
    [require('../src/lib/app/dailyPaywall').DAILY_PAYWALL_KEY, require('../src/lib/app/dailyPaywall').dailyDay(Date.now())],
    [require('../src/lib/app/warmBf').WARM_BF_KEY, require('../src/lib/app/warmBf').warmDay(Date.now())],
  ]) {
    h.values.clear(); h.values.set(key, mark);
    assert.equal(await h.mount(),undefined); h.unmount();
  }
  h.values.clear(); h.invalidate();
  assert.equal(await h.mount(),undefined); h.unmount();
});

test('대시보드 밖 가격 응답 대기 호스트에서 40일 만료 주간 조회 0회', async () => {
  const h = noticeHarness();
  h.setOffer(h.offer);
  const p = customer(40*day).entitlements.all.pro;
  h.values.set('signumhq.priceOffer.v1', ['pending','ios',monthly,Date.parse(p.latestPurchaseDate),Date.parse(p.expirationDate)].join('|'));
  const view = await h.mount(true);
  assert.equal(view,undefined);
  assert.equal(h.lookups,0);
  h.unmount();
});

test('준비되지 않은 주간 오퍼는 같은 대시보드 탭 복귀에도 한 번만 조회한다', async () => {
  const h = noticeHarness();
  assert.equal(await h.mount(),undefined);
  await h.resume(); await h.resume();
  assert.equal(h.lookups,1);
  h.unmount();
});

test('호스트 없는 탭에서 40일 만료 무료 사용자는 일일 페이월을 보고 주간 상품 조회는 0회', async t => {
  const pathname = '/ko/app-view/watchlist';
  const info = customer(40 * day);
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
  const states: any[] = [];
  let weekLoads = 0;
  let delayed!: () => void;
  Object.assign(globalThis, { window: { location: { pathname }, localStorage: storage, Capacitor: {getPlatform: () => 'ios'},
    setTimeout: (fn: () => void) => { delayed = fn; }, clearTimeout() {} },
    document: {visibilityState: 'visible', querySelector: () => null, addEventListener() {}, removeEventListener() {}} });
  t.mock.method(globalThis, 'fetch', async url => { assert.equal(url, '/api/app/daily-paywall'); return Response.json({on:true}); });
  const deps = (name: string) => {
    if (name === 'react') return { useEffect: (fn: Function) => fn(), useState: (v: unknown) => [v, (s: unknown) => states.push(s)],
      useRef: (current: unknown) => ({ current }) };
    if (name === 'next/navigation') return { usePathname: () => pathname };
    if (name.endsWith('/useProStatus')) return { useProStatus: () => ({ isPro:false, ready:true, trialsReady:true, iapAvailable:true, offers:[{plan:'monthly'}] }) };
    if (name.endsWith('/useReviewPrompt')) return { reviewBlockReason: () => null, reviewRequestedAt: () => 0 };
    if (name.endsWith('/gatePaywall')) return { ...require(name), checkStorePro: async ({fetchPro}: any) => await fetchPro() ? 'pro' : 'free' };
    if (name.endsWith('/revenueCat')) return { initRevenueCat: async () => true, isProFromCustomerInfo: () => false };
    if (name === '@revenuecat/purchases-capacitor') return { Purchases: { getCustomerInfo: async () => ({customerInfo: info}) } };
    if (name.endsWith('/codeuserWeek')) return { resolveCodeuserWeek: async () => { weekLoads++; return {platform:'ios'}; } };
    if (name === 'react/jsx-runtime' || name.startsWith('@/lib/app/')) return require(name);
    return {};
  };
  loadComponent('DailyPaywallGate', deps).DailyPaywallGate();
  delayed();
  await new Promise(r => setImmediate(r));
  assert.equal(weekLoads, 0);
  assert.equal(states[0]?.locale, 'ko');
  const { DAILY_PAYWALL_KEY, dailyDay } = require('../src/lib/app/dailyPaywall');
  assert.equal(storage.getItem(DAILY_PAYWALL_KEY), dailyDay(Date.now()));
});
