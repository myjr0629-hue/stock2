import assert from 'node:assert/strict';
import test from 'node:test';
import type { PurchasesPackage, SubscriptionOption } from '@revenuecat/purchases-capacitor';
import type Module from 'node:module';
import { buyIndiaPrepaid, loadIndiaPrepaid } from '../src/services/indiaPrepaid';
import { isStoreFlowActive, subscribeStoreFlow } from '../src/services/revenueCat';
import { publishAppActivity } from '../src/lib/native/appActivity';
import { foregroundProSync } from '../src/lib/app/foregroundProSync';
import { proPurchaseState } from '../src/lib/app/proPurchaseState';

const productId = 'com.signumhq.app.pro.monthly:prepaid-1w-in';
const option = { productId: 'com.signumhq.app.pro.monthly', id: 'prepaid-1w-in', isBasePlan: true, storeProductId: productId, isPrepaid: true, billingPeriod: { iso8601: 'P1W' } } as SubscriptionOption;
const pkg = {
  identifier: 'india_prepaid_7d', product: {
    identifier: productId, defaultOption: option, subscriptionPeriod: 'P1W', currencyCode: 'INR', priceString: '₹60.00',
  },
} as PurchasesPackage;

const shown = { option, priceString: pkg.product.priceString };

function fixture(platform: string, countryCode: string, packages?: PurchasesPackage[]) {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  let storefrontReads = 0;
  let offeringReads = 0;
  let offeringWait: Promise<void> | undefined;
  let error: unknown = null;
  let active: Record<string, unknown> = { pro: {} };
  let response: Promise<void> | undefined;
  const purchased: SubscriptionOption[] = [];
  let packageCalls = 0;
  const sdk = {
    getStorefront: async () => { storefrontReads++; return { countryCode }; },
    getOfferings: async () => {
      offeringReads++;
      await offeringWait;
      return { all: packages && { india_prepaid: { availablePackages: packages } } || {}, current: { availablePackages: [pkg] } };
    },
    purchasePackage: async () => { packageCalls++; throw Error('unexpected package purchase'); },
    purchaseSubscriptionOption: async ({ subscriptionOption }: { subscriptionOption: SubscriptionOption }) => {
      purchased.push(subscriptionOption);
      await response;
      if (error) throw error;
      return { customerInfo: { entitlements: { active } } };
    },
  };
  const id = require.resolve('@revenuecat/purchases-capacitor');
  require.cache[id] = { filename: id, id, loaded: true, exports: { Purchases: sdk } } as Module;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform },
  } });
  return { page, purchased, delayOfferings: (wait: Promise<void>) => { offeringWait = wait; }, packageCalls: () => packageCalls, delay: (wait: Promise<void>) => { response = wait; },
    entitlements: (value: typeof active) => { active = value; }, counts: () => [storefrontReads, offeringReads], reject: (e: unknown) => { error = e; } };
}

test('only Android India with the specified package exposes the exact store price', async () => {
  for (const country of ['IN', 'IND']) {
    const f = fixture('android', country, [pkg]);
    assert.deepEqual(await loadIndiaPrepaid(), shown);
    assert.deepEqual(f.counts(), [1, 1]);
  }
  for (const platform of ['ios', 'web']) {
    const f = fixture(platform, 'IN', [pkg]);
    assert.equal(await loadIndiaPrepaid(), null);
    assert.deepEqual(f.counts(), [0, 0]);
  }
  const abroad = fixture('android', 'US', [pkg]);
  assert.equal(await loadIndiaPrepaid(), 'not_in');
  assert.deepEqual(abroad.counts(), [1, 0]);
});

test('missing offering, package, price or wrong base plan cannot be purchased from the card', async () => {
  for (const packages of [undefined, [], [{ ...pkg, identifier: 'another' }],
    [{ ...pkg, product: { ...pkg.product, priceString: '' } }],
    [{ ...pkg, product: { ...pkg.product, identifier: 'monthly' } }]]) {
    const f = fixture('android', 'IN', packages);
    const expected = !packages ? 'no_offering' : !packages.some(p => p.identifier === pkg.identifier) ? 'no_package' : 'prepaid_hidden_mismatch';
    assert.equal(await loadIndiaPrepaid(), expected);
    assert.equal(f.purchased.length, 0);
  }
});

test('each attempt passes the displayed option to RC, classifies its result and permits another attempt', async () => {
  const f = fixture('android', 'IN', [pkg]);
  for (const [error, stage] of [
    [{ code: '20' }, 'prepaid_pending'], [{ code: 1 }, 'prepaid_cancel'],
    [new Error('offline'), 'prepaid_error'], [null, 'prepaid_success'],
  ] as const) {
    f.reject(error);
    assert.equal(await buyIndiaPrepaid(shown, () => true), stage);
    assert.equal(proPurchaseState.getSnapshot(), false);
    assert.equal(isStoreFlowActive(), false);
  }
  assert.equal(f.packageCalls(), 0);
  assert.equal(f.purchased.length, 4);
  assert.ok(f.purchased.every(p => p === option));
});

test('only the selected Play option can establish a prepaid week', async () => {
  for (const product of [
    { currencyCode: 'USD' }, { subscriptionPeriod: 'P1M' }, { defaultOption: null },
    { defaultOption: { ...option, isPrepaid: false }, subscriptionOptions: [option] },
    { defaultOption: { ...option, isPrepaid: undefined } },
    { defaultOption: { ...option, storeProductId: 'another' } },
    { defaultOption: { ...option, productId: 'another' } },
    { defaultOption: { ...option, id: 'monthly' } },
    { defaultOption: { ...option, isBasePlan: false } },
    { defaultOption: { ...option, billingPeriod: null } },
    { defaultOption: { ...option, billingPeriod: { iso8601: 'P1M' } } },
  ]) {
    fixture('android', 'IN', [{ ...pkg, product: { ...pkg.product, ...product } } as PurchasesPackage]);
    assert.equal(await loadIndiaPrepaid(), 'prepaid_hidden_mismatch');
  }
});

test('60 seconds in Play, leaving and reopening still allow only one purchase and skip foreground sync', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture('android', 'IN', [pkg]);
  let finish!: () => void;
  f.delay(new Promise<void>(resolve => { finish = resolve; }));
  const changes: boolean[] = [];
  const unsubscribe = subscribeStoreFlow(() => changes.push(isStoreFlowActive()));
  const first = buyIndiaPrepaid(shown, () => true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.purchased.length, 1);
  assert.equal(isStoreFlowActive(), true);
  assert.equal(proPurchaseState.getSnapshot(), true);
  unsubscribe();
  t.mock.timers.tick(60_000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(isStoreFlowActive(), true);
  const reopened = subscribeStoreFlow(() => changes.push(isStoreFlowActive()));
  assert.equal(buyIndiaPrepaid(shown, () => true), null);
  let syncs = 0;
  assert.equal(await foregroundProSync({
    isPro: async () => false, storeFlow: isStoreFlowActive,
    sync: async () => { syncs++; }, notifyPro() {},
  }, { lastAt: null, inflight: false }), 'skip');
  assert.equal(syncs, 0);
  proPurchaseState.confirm(); // An entitlement listener can fire before Play resolves.
  assert.equal(proPurchaseState.getSnapshot(), true);
  let regularCalls = 0;
  await proPurchaseState.run(async () => { regularCalls++; return { ok: true, isPro: true }; }, async () => true);
  assert.equal(regularCalls, 0);
  assert.equal(f.purchased.length, 1);
  finish();
  assert.equal(await first, 'prepaid_success');
  reopened();
  assert.deepEqual(changes, [true, false]);
  assert.equal(isStoreFlowActive(), false);
});

test('empty entitlement waits for the regular sheet recheck and counts its confirmed result', async t => {
  const f = fixture('android', 'IN', [pkg]);
  const redeem = require('../src/lib/app/redeem');
  let result = Promise.resolve(false);
  const checks: string[] = [];
  t.mock.method(redeem, 'refreshProAfterRedeem', (path: string) => { checks.push(path); return result; });
  assert.equal(await buyIndiaPrepaid(shown, () => true), 'prepaid_success');
  assert.deepEqual(checks, []);
  f.entitlements({ other: {} });
  for (const pro of [false, true]) {
    let finish!: (value: boolean) => void;
    result = new Promise(resolve => { finish = resolve; });
    const purchase = buyIndiaPrepaid(shown, () => true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(isStoreFlowActive(), true);
    assert.equal(buyIndiaPrepaid(shown, () => true), null);
    finish(pro);
    assert.equal(await purchase, pro ? 'prepaid_success' : 'prepaid_pending_ent');
    assert.equal(isStoreFlowActive(), false);
  }
  assert.deepEqual(checks, ['sheet', 'sheet']);
});

test('a refreshed mapping must still match the card before its original option can be purchased', async () => {
  const packages = [pkg];
  const f = fixture('android', 'IN', packages);
  const offer = await loadIndiaPrepaid();
  assert.ok(offer && typeof offer !== 'string');
  packages[0] = { ...pkg, product: { ...pkg.product, defaultOption: { ...option, id: 'monthly', isPrepaid: false } } };
  assert.equal(await buyIndiaPrepaid(offer, () => true), 'prepaid_hidden_mismatch');
  assert.equal(f.purchased.length, 0);
  assert.equal(f.packageCalls(), 0);
  assert.equal(proPurchaseState.getSnapshot(), false);

  packages[0] = { ...pkg, product: { ...pkg.product, defaultOption: { ...option } } };
  assert.equal(await buyIndiaPrepaid(offer, () => true), 'prepaid_success');
  assert.equal(f.purchased[0], offer.option);
  assert.notEqual(f.purchased[0], packages[0].product.defaultOption);
});

test('hidden WebView or native pause during refresh never starts a store purchase', async () => {
  for (const state of ['hidden', 'paused']) {
    const f = fixture('android', 'IN', [pkg]);
    let finish!: () => void;
    f.delayOfferings(new Promise<void>(resolve => { finish = resolve; }));
    const attempt = buyIndiaPrepaid(shown, () => true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(f.counts(), [1, 1]);
    if (state === 'hidden') f.page.visibilityState = 'hidden';
    else publishAppActivity(false);
    try {
      finish();
      assert.equal(await attempt, null);
      assert.equal(f.purchased.length, 0);
      assert.equal(f.packageCalls(), 0);
    } finally {
      publishAppActivity(true);
    }
  }
});

test('closing a refreshing card leaves another sheet free to purchase monthly before the reply', async () => {
  const f = fixture('android', 'IN', [pkg]);
  let finish!: () => void;
  f.delayOfferings(new Promise<void>(resolve => { finish = resolve; }));
  const changes: boolean[] = [];
  const unsubscribe = proPurchaseState.subscribe(() => changes.push(proPurchaseState.getSnapshot()));
  let open = true;
  const attempt = buyIndiaPrepaid(shown, () => open);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.counts(), [1, 1]);
  open = false;
  assert.deepEqual(changes, []);
  assert.equal(isStoreFlowActive(), false);
  let monthlyCalls = 0;
  try {
    const monthly = await proPurchaseState.run(async () => {
      monthlyCalls++;
      return { ok: true, isPro: true };
    }, async () => false);
    assert.deepEqual(monthly, { ok: true, isPro: true });
    assert.equal(monthlyCalls, 1);
  } finally {
    finish();
    unsubscribe();
  }
  assert.equal(await attempt, null);
  assert.equal(f.purchased.length, 0);
  assert.equal(f.packageCalls(), 0);
  assert.equal(proPurchaseState.getSnapshot(), false);
  assert.equal(isStoreFlowActive(), false);
});

test('coupon monthly during prepaid produces no SDK call, entitlement check or purchase funnel result', async () => {
  const { runCouponPurchase } = await import('../src/lib/app/couponGuide');
  const { outcomeStage } = await import('../src/lib/app/funnelSchema');
  const f = fixture('android', 'IN', [pkg]);
  let finish!: () => void;
  f.delay(new Promise<void>(resolve => { finish = resolve; }));
  const prepaid = buyIndiaPrepaid(shown, () => true);
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.purchased.length, 1);
    const events: string[] = [];
    let monthlyCalls = 0, rechecks = 0;
    const recheck = async () => { rechecks++; return false; };
    const result = await runCouponPurchase({
      redeemOpened: true, codeAppliedConfirmed: true, track: stage => events.push(stage),
      notifyPro: () => assert.fail('unexpected PRO'), recheck,
      purchase: async () => {
        const outcome = await proPurchaseState.run(async () => {
          monthlyCalls++;
          return { ok: true, isPro: false };
        }, recheck);
        const event = outcomeStage('buy', outcome);
        if (event) events.push(event.stage);
        return outcome;
      },
    });
    assert.equal(result, 'busy');
    assert.deepEqual(events, ['code_cta']);
    assert.equal(monthlyCalls, 0);
    assert.equal(rechecks, 0);
    assert.equal(f.packageCalls(), 0);
  } finally {
    finish();
    assert.equal(await prepaid, 'prepaid_success');
  }
});
