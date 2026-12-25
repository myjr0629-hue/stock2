import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRO_ANNUAL_PRODUCT_ID, PRO_MONTHLY_PRODUCT_ID } from '../src/config/iap';
import { ANNUAL_SWITCH_KEY, PAID_OFF_KEY, annualSwitchCopy, annualSwitchPeriod, annualSwitchValue, canShowPaid, markPaidShown } from '../src/lib/app/paidRenewalOff';
import { isFunnelStage } from '../src/lib/app/funnelSchema';

const now = Date.now(), day = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
function snapshot(changes: any = {}, platform = 'ios') {
  const pro = { isActive: true, periodType: 'NORMAL', willRenew: true, ownershipType: 'PURCHASED', isSandbox: false,
    store: platform === 'android' ? 'PLAY_STORE' : 'APP_STORE', productIdentifier: PRO_MONTHLY_PRODUCT_ID,
    latestPurchaseDate: iso(now - 25 * day), expirationDate: iso(now + 5 * day), ...changes };
  return { platform, customerInfo: { entitlements: { active: { pro }, all: { pro } }, activeSubscriptions: changes.subs ?? [pro.productIdentifier] } as any };
}
const check = (c: any = {}, p = 'ios') => annualSwitchPeriod(snapshot(c, p).customerInfo, p, now);
const plans: any[] = [{ plan: 'monthly', priceString: '$9.99', price: 9.99, currencyCode: 'USD' },
  { plan: 'annual', priceString: '$74.99', price: 74.99, currencyCode: 'USD', pricePerMonthString: '$6.24' }];

test('대상은 아이폰·갱신 켜진 유료 월간·갱신 1~10일 전뿐', () => {
  assert.ok(check());
  for (const c of [{ willRenew: false }, { periodType: 'TRIAL' }, { periodType: 'INTRO' }, { isSandbox: true }, { ownershipType: 'FAMILY_SHARED' },
    { productIdentifier: PRO_ANNUAL_PRODUCT_ID }, { subs: [PRO_MONTHLY_PRODUCT_ID, PRO_ANNUAL_PRODUCT_ID] },
    { billingIssueDetectedAt: iso(now) }, { store: 'PROMOTIONAL' }, { store: 'STRIPE' },
    { expirationDate: iso(now + 11 * day) }, { expirationDate: iso(now + day / 2) }]) assert.equal(check(c), null, JSON.stringify(c));
  assert.equal(check({}, 'android'), null);
});

test('가격은 스토어 문자열만, 하나라도 없거나 통화가 다르면 안내 없음', () => {
  assert.deepEqual(annualSwitchValue(plans), { price: '$74.99', perMonth: '$6.24', pct: 37 });
  assert.equal(annualSwitchValue([plans[1]]), null);
  assert.equal(annualSwitchValue([plans[0], { ...plans[1], currencyCode: 'KRW' }]), null);
  assert.equal(annualSwitchValue([plans[0], { ...plans[1], pricePerMonthString: null }]), null);
  assert.equal(annualSwitchValue([]), null);
});

test('기간당 한 번 · 갱신 끔 안내 표식과 섞이지 않는다', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const target = { ...check()!, annual: annualSwitchValue(plans)! };
  assert.ok(markPaidShown(store, target, now));
  assert.ok(m.has(ANNUAL_SWITCH_KEY)); assert.ok(!m.has(PAID_OFF_KEY));
  assert.equal(canShowPaid(store, target, now + 2 * day), false);
});

test('세 언어 문구에 가격·월 환산·적용일이 들어가고 미치환 값이 없다', () => {
  for (const l of ['ko', 'en', 'ja']) {
    const c = annualSwitchCopy(l, new Date(2027, 0, 5, 12).getTime(), annualSwitchValue(plans)!);
    const all = Object.values(c).join(' ');
    for (const s of ['37%', '$74.99', '$6.24', 'App Store']) assert.ok(all.includes(s), l + s);
    assert.ok(!/undefined|null|NaN|\$\{/.test(all));
  }
  assert.ok(isFunnelStage('annual_sw_show') && isFunnelStage('annual_sw_manage'));
});

test('스위치 꺼짐·가격 없음·도중 해지·연간 전환이면 준비하지 않는다', async () => {
  const stub = (n: string, e: unknown) => { const id = require.resolve(n); require.cache[id] = { id, filename: id, loaded: true, exports: e } as any; };
  let on: unknown = true, offers: any = plans, fresh = snapshot(), calls: string[] = [];
  stub('../src/services/revenueCat', { isStoreFlowActive: () => false, rawProOffers: async () => { if (offers instanceof Error) throw offers; return offers; } });
  stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async () => fresh });
  const m = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v) },
    document: { visibilityState: 'visible', querySelector: () => null } });
  global.fetch = (async (u: string) => { calls.push(u); return Response.json({ on }); }) as any;
  const { prepareAnnualSwitch } = require('../src/services/paidRenewalOff');
  const yes = () => true;
  assert.equal((await prepareAnnualSwitch(snapshot(), yes)).annual.pct, 37);
  assert.deepEqual(calls, ['/api/app/annual-switch']);
  on = false; assert.equal(await prepareAnnualSwitch(snapshot(), yes), null); on = true;
  for (offers of [[], Error('store')]) assert.equal(await prepareAnnualSwitch(snapshot(), yes), null);
  offers = plans;
  fresh = snapshot({ willRenew: false }); assert.equal(await prepareAnnualSwitch(snapshot(), yes), null);
  fresh = snapshot({ productIdentifier: PRO_ANNUAL_PRODUCT_ID }); assert.equal(await prepareAnnualSwitch(snapshot(), yes), null);
  fresh = snapshot(); assert.equal(await prepareAnnualSwitch(snapshot(), () => false), null);
  calls = []; assert.equal(await prepareAnnualSwitch(snapshot({}, 'android'), yes), null); assert.equal(calls.length, 0);
  assert.equal(m.size, 0);
});
