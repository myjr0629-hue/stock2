import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRO_ANNUAL_PRODUCT_ID, PRO_MONTHLY_PRODUCT_ID } from '../src/config/iap';
import { PAID_OFF_KEY, canShowPaid, markPaidShown, paidCopy, paidMonthlyPeriod } from '../src/lib/app/paidRenewalOff';
import { localDayKey, TRIAL_KEEP_BF_KEY, trialRenewalOffNotice } from '../src/lib/app/trialRenewalOff';
import { couponGuide } from '../src/lib/app/couponGuide';
import { beginPaymentSheetRequest } from '../src/lib/app/paymentSheetActivity';
import { DAILY_PAYWALL_KEY } from '../src/lib/app/dailyPaywall';
import { GATE_DAY_KEY, PAYWALL_OPEN_KEY, TRIAL_ANNOUNCE_KEY, TRIAL_OFF_KEYS } from '../src/lib/app/trialAnnounce';
import { isFunnelSrc, isFunnelStage } from '../src/lib/app/funnelSchema';

const now = Date.now(), day = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
function snapshot(changes = {}, platform = 'ios') {
  const pro = { isActive: true, periodType: 'NORMAL', willRenew: false, ownershipType: 'PURCHASED', isSandbox: false,
    store: platform === 'android' ? 'PLAY_STORE' : 'APP_STORE', productIdentifier: PRO_MONTHLY_PRODUCT_ID,
    latestPurchaseDate: iso(now - day), expirationDate: iso(now + 29 * day), ...changes };
  const subs = (changes as any).__subs ?? [pro.productIdentifier];
  return { platform, customerInfo: { entitlements: { active: { pro }, all: { pro } }, activeSubscriptions: subs } as any };
}
const check = (changes = {}, platform = 'ios') => paidMonthlyPeriod(snapshot(changes, platform).customerInfo, platform, now);
const values = new Map<string, string>();
const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };

test('활성 유료 월간·남은 기간 양수·같은 스토어만, 기존 체험 판정과 분리', () => {
  assert.ok(check());
  assert.ok(check({ expirationDate: iso(now + 1) }));
  assert.ok(check({ productIdentifier: PRO_MONTHLY_PRODUCT_ID + ':monthly' }, 'android'));
  for (const bad of [{ periodType: 'TRIAL' }, { periodType: 'INTRO' }, { isActive: false }, { isSandbox: true },
    { isSandbox: undefined }, { willRenew: true }, { willRenew: undefined }, { ownershipType: 'FAMILY_SHARED' },
    { productIdentifier: PRO_ANNUAL_PRODUCT_ID }, { expirationDate: iso(now) }, { expirationDate: iso(now - 1) },
    { latestPurchaseDate: iso(now + 1) }, { expirationDate: null }, { billingIssueDetectedAt: iso(now) },
    { billingIssueDetectedAtMillis: now }, { store: 'PLAY_STORE' }]) assert.equal(check(bad), null);
  assert.equal(check({}, 'web'), null);
  // 관문 12150634 #1: 다른 활성 구독(연간 등)이 함께 있으면 «PRO 이용이 끝나요»가 거짓 → 미노출.
  assert.equal(check({ __subs: [PRO_MONTHLY_PRODUCT_ID, PRO_ANNUAL_PRODUCT_ID] }), null);
  assert.equal(check({ __subs: [] }), null);
  assert.deepEqual(check({ __subs: undefined, productIdentifier: PRO_MONTHLY_PRODUCT_ID }), check());
  assert.equal(check({ store: 'APP_STORE' }, 'android'), null);
  assert.equal(check({ productPlanIdentifier: 'annual' }, 'android'), null);
  assert.equal(trialRenewalOffNotice(snapshot().customerInfo, 'ios', now, null), null);
  assert.equal(trialRenewalOffNotice(snapshot({ periodType: 'TRIAL' }).customerInfo, 'ios', now, null, undefined, { early: null })?.kind, 'early');
});

test('같은 기간 재방문·당일 다른 안내 차단, 새 기간은 허용, 저장 실패 시 중단', () => {
  const target = check()!, today = localDayKey(now);
  for (const [key, value] of [[GATE_DAY_KEY, today], [DAILY_PAYWALL_KEY, today], [PAYWALL_OPEN_KEY, String(now)],
    [TRIAL_ANNOUNCE_KEY, String(now)], ...[...TRIAL_OFF_KEYS, TRIAL_KEEP_BF_KEY].map(k => [k, 'period|' + today])]) {
    values.clear(); values.set(key, value);
    assert.equal(canShowPaid(storage, target, now), false, key);
  }
  values.clear();
  assert.equal(markPaidShown({ ...storage, setItem() { throw Error(); } }, target, now), false);
  assert.ok(markPaidShown(storage, target, now));
  assert.equal(markPaidShown(storage, target, now + day), false);
  const next = check({ expirationDate: iso(now + 60 * day) })!;
  assert.equal(canShowPaid(storage, next, now), false);
  assert.equal(canShowPaid(storage, next, now + 31 * day), true);
  values.clear();
});

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
}

test('Redis 미설정·오류는 OFF, 1만 ON, 캐시 금지', async () => {
  let value: unknown;
  stub('@upstash/redis', { Redis: { fromEnv: () => ({ get: async (key: string) => {
    assert.equal(key, 'paid-renewoff:on');
    if (value instanceof Error) throw value;
    return value;
  } }) } });
  const { GET } = require('../src/app/api/app/paid-renewoff/route');
  for (value of [null, 0, true, 'yes', Error(), 1, '1']) {
    const response = await GET();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { on: value === 1 || value === '1' });
  }
});

let fresh = snapshot(), on: unknown = true, reads = 0, requests = 0;
let failEntry = false;
let update: ((info: unknown) => void) | undefined;
stub('@revenuecat/purchases-capacitor', { Purchases: {
  async addCustomerInfoUpdateListener(listener: typeof update) { update = listener; return 'listener'; },
  async removeCustomerInfoUpdateListener({ listenerToRemove }: { listenerToRemove: string }) {
    assert.equal(listenerToRemove, 'listener');
    update = undefined;
  },
} });
const hits: string[] = [];
stub('../src/lib/app/funnel', { trackFunnel(stage: string, { src }: { src: string }) {
  assert.equal(src, 'paid_renewoff'); assert.ok(isFunnelStage(stage)); hits.push(stage);
} });
stub('../src/services/revenueCat', { isStoreFlowActive: () => false });
let initial = snapshot();
stub('../src/services/trialRenewalOff', {
  beginTrialRenewalOffEntry() {}, refreshTrialRenewalOffOnResume() {},
  loadFreshTrialRenewalOff: async () => { if (failEntry) throw Error('SDK'); return initial; },
  readTrialRenewalOff: async (invalidate: boolean) => { assert.equal(invalidate, true); reads++; return fresh; },
});
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage, location: { search: '' },
  window: { localStorage: storage, setTimeout, clearTimeout }, document: { visibilityState: 'visible' } });
global.fetch = async url => {
  assert.equal(url, '/api/app/paid-renewoff'); requests++;
  if (on instanceof Error) throw on;
  return Response.json({ on });
};
const { preparePaidRenewal } = require('../src/services/paidRenewalOff');
const current = () => true;
test('OFF·읽기 실패 시 추가 조회 없음, 갱신·기간 변경·진입 취소 시 표시하지 않음', async () => {
  assert.equal(await preparePaidRenewal(snapshot({ periodType: 'TRIAL' }), current), null);
  assert.equal(requests, 0);
  for (on of [false, 'true', Error()]) assert.equal(await preparePaidRenewal(initial, current), null);
  assert.equal(reads + values.size + hits.length, 0);
  on = true;
  fresh = snapshot({ willRenew: true });
  assert.equal(await preparePaidRenewal(initial, current), null);
  fresh = snapshot({ expirationDate: iso(now + 20 * day) });
  assert.equal(await preparePaidRenewal(initial, current), null);
  for (const platform of ['ios', 'android']) {
    fresh = snapshot({}, platform);
    assert.deepEqual(await preparePaidRenewal(fresh, current), check({}, platform));
    assert.equal(await preparePaidRenewal(fresh, () => false), null);
  }
});

const blockers = [
  () => { const { id } = couponGuide.open({ locale: 'ko' }); return () => couponGuide.close(id); },
  beginPaymentSheetRequest,
];
test('쿠폰·결제 요청이 DOM보다 먼저 오면 조회·기록 없이 보류, 해제 후 같은 기간 표시 가능', async () => {
  fresh = snapshot();
  for (const block of blockers) {
    const before = requests;
    const release = block();
    assert.equal(await preparePaidRenewal(initial, current), null);
    assert.equal(requests, before);
    assert.equal(values.size, 0);
    release();
    assert.deepEqual(await preparePaidRenewal(initial, current), check());
  }
});

test('세 언어 만료 문구와 현지 날짜, 관리 복귀 퍼널 세 단계', async () => {
  const sample = new Date(2027, 0, 15, 12).getTime();
  for (const [locale, title, body] of [
    ['ko', '자동 갱신이 꺼져 있어요', 'PRO 이용이 1월 15일(금)에 끝나요. 갱신을 다시 켜면 끊김 없이 이어집니다.'],
    ['en', 'Auto-renewal is off', 'Your PRO access ends on Fri, Jan 15. Turn renewal back on to keep it without a gap.'],
    ['ja', '自動更新がオフになっています', 'PROのご利用は1月15日(金)に終了します。自動更新をオンに戻すと、そのまま続けてご利用いただけます。'],
  ]) {
    const c = paidCopy(locale, sample);
    assert.equal(c.title, title);
    assert.equal(c.body.replace(/\u00a0/g, ' '), body);
  }
  assert.ok(isFunnelSrc('paid_renewoff'));
  const { paidRenewalRow, STAGES } = require('../scripts/mkt-funnel.js');
  assert.deepEqual(STAGES.filter((stage: string) => stage.startsWith('paid_off_')),
    ['paid_off_show', 'paid_off_manage', 'paid_off_renew_on']);
  const row = await paidRenewalRow('test', ['a', 'b'], async (keys: string[]) => keys.map(k => {
    assert.match(k, /^test:paid_off_(show|manage|renew_on):paid_renewoff:(ios|android):[ab]$/);
    return k.includes('paid_off_manage') ? 2 : 1;
  }));
  assert.equal(row, '유료 월간 갱신 꺼짐 · 표시 4 · 관리 탭 8 · 복귀 후 갱신 켜짐 4');
});

test('대시보드 시트 표시·관리 탭·복귀 1회, OFF 및 priceOnly에서는 표시하지 않음', async () => {
  const hooks: unknown[] = [], effects: Function[] = [], layouts: Function[] = [];
  let cursor = 0, managed = '', refresh = 0;
  const events = new EventTarget();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  Object.assign(document, { querySelector: () => null, addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events) });
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  stub('react/jsx-runtime', { jsx, jsxs: jsx, Fragment: 'fragment' });
  stub('react', {
    useState(v: unknown) { const i = cursor++; if (!(i in hooks)) hooks[i] = v; return [hooks[i], (next: unknown) => hooks[i] = next]; },
    useRef(v: unknown) { return hooks[cursor++] ??= { current: v }; },
    useEffect: (fn: Function) => effects.push(fn), useLayoutEffect: (fn: Function) => layouts.push(fn),
    useCallback: (fn: Function) => fn, useId: () => 'heading',
  });
  stub('next/dynamic', { default: () => () => null, __esModule: true });
  stub('@capacitor/app', { App: { addListener: async () => ({ remove() {} }) } });
  stub('../src/lib/app/subscriptionManagement', { openSubscriptionManagement: async (store: string) => { managed = store; } });
  stub('../src/lib/app/trialPushReport', { reportTrialPush() {} });
  stub('../src/components/app/watchlist/BottomSheet', { useLayer: () => () => true, useBackToClose() {} });
  stub('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
  for (const css of ['GiftAnnounceSheet', 'ProPaywall', 'BlackFridaySheet']) stub('../src/components/app/' + css + '.module.css', {});
  require('../src/services/trialRenewalOff').refreshTrialRenewalOffOnResume = () => { refresh++; };
  const { TrialRenewalOffNotice } = require('../src/components/app/TrialRenewalOffNotice');
  const render = (priceOnly = false) => {
    cursor = 0;
    effects.length = 0;
    return TrialRenewalOffNotice({ locale: 'ko', priceOnly }).props.children[0];
  };
  const resume = async (background = true) => {
    for (const visibilityState of background ? ['hidden', 'visible'] : []) {
      Object.assign(document, { visibilityState });
      events.dispatchEvent(new Event('visibilitychange'));
    }
    events.dispatchEvent(new Event('app:resume'));
    await tick();
  };
  const mount = async (priceOnly = false) => {
    hooks.length = layouts.length = hits.length = 0;
    values.clear();
    render(priceOnly);
    const cleanup = effects[0]();
    await tick();
    return cleanup;
  };
  on = false;
  let cleanup = await mount();
  assert.equal(render(), null);
  assert.equal(values.size + hits.length, 0);
  cleanup();
  on = true;
  cleanup = await mount(true);
  assert.equal(render(true), null);
  cleanup();
  for (const block of blockers) {
    fresh = initial = snapshot();
    cleanup = await mount();
    const element = render();
    element.type(element.props);
    const release = block(); // 준비 완료 뒤, 표시 기록 바로 전
    layouts[0]();
    assert.equal(render(), null);
    assert.equal(values.size + hits.length, 0);
    release();
    await resume();
    assert.ok(render());
    cleanup();
  }
  for (const platform of ['android', 'ios']) {
    for (const change of [{ willRenew: true }, { isActive: false }, { productIdentifier: PRO_ANNUAL_PRODUCT_ID }]) {
      fresh = initial = snapshot({}, platform);
      cleanup = await mount();
      const element = render();
      element.type(element.props);
      const unwatch = layouts[0]();
      await tick();
      const mark = values.get(PAID_OFF_KEY);
      assert.ok(mark);
      update!(initial.customerInfo);
      assert.ok(render());
      update!(snapshot(change, platform).customerInfo);
      assert.equal(render(), null);
      unwatch();
      assert.equal(update, undefined);
      assert.equal(values.get(PAID_OFF_KEY), mark);
      await resume();
      assert.equal(render(), null);
      assert.deepEqual(hits, ['paid_off_show']);
      cleanup();
    }
    fresh = initial = snapshot({}, platform);
    cleanup = await mount();
    const element = render();
    element.type(element.props);
    const unwatch = layouts[0]();
    await resume(false);
    assert.ok(render());
    fresh = snapshot({ willRenew: true }, platform);
    await resume(false);
    assert.equal(render(), null);
    assert.ok(values.has(PAID_OFF_KEY));
    assert.deepEqual(hits, ['paid_off_show']);
    unwatch();
    cleanup();
  }
  refresh = 0;
  for (const platform of ['android', 'ios']) for (const result of ['on', 'off', 'ineligible', 'periodChanged', 'exception']) {
    fresh = initial = snapshot({}, platform);
    cleanup = await mount();
    const element = render();
    const body = element.type(element.props).props.children.props.children;
    assert.deepEqual(body.slice(1).map((button: any) => [button.type, button.props.children]),
      [['button', '구독 관리에서 갱신 다시 켜기'], ['button', '닫기']]);
    layouts[0]()();
    const unwatch = layouts[0]();
    body[1].props.onClick();
    unwatch();
    assert.equal(managed, platform === 'ios' ? 'APP_STORE' : 'PLAY_STORE');
    assert.deepEqual(hits, ['paid_off_show', 'paid_off_manage']);
    failEntry = result === 'exception';
    initial = snapshot({
      willRenew: result !== 'off', isActive: result !== 'ineligible',
      ...(result === 'periodChanged' && { expirationDate: iso(now + 60 * day) }),
    }, platform);
    await resume(platform === 'android');
    assert.equal(render(), null);
    assert.ok(values.has(PAID_OFF_KEY));
    failEntry = false;
    initial = snapshot({ willRenew: true }, platform);
    await resume();
    assert.equal(render(), null);
    assert.deepEqual(hits, ['paid_off_show', 'paid_off_manage', ...(result === 'on' ? ['paid_off_renew_on'] : [])]);
    cleanup();
  }
  assert.equal(refresh, 20);
});
