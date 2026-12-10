import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { hardGateOfferEvent } from '../src/lib/app/hardGateOffer';
import { outcomeStage } from '../src/lib/app/funnelSchema';

const free = { isBasePlan: false, freePhase: { billingPeriod: { iso8601: 'P7D' } } };
const base = { isBasePlan: true, freePhase: null };
const discount = { isBasePlan: false, freePhase: null };

test('표시와 SDK 상태를 한 쌍으로 기록하고 옵션 ID·가격을 배제한다', () => {
  const withMetadata = { defaultOption: { ...free, id: 'mock-option' }, priceString: 'mock-price' };
  for (const [product, src] of [
    [{ defaultOption: base, subscriptionOptions: [base] }, 'hg_opt_base_none'],
    [{ defaultOption: base, subscriptionOptions: [base, free] }, 'hg_opt_base_free'],
    [{ defaultOption: discount, subscriptionOptions: [discount, free] }, 'hg_opt_other_free'],
    [{ defaultOption: null, subscriptionOptions: null }, 'hg_opt_other_none'],
    [withMetadata, 'hg_opt_trial'],
  ] as const) {
    assert.deepEqual(hardGateOfferEvent('annual', false, 'android', product), { stage: 'hg_annual_price', src });
  }
  assert.deepEqual(hardGateOfferEvent('monthly', true, 'ios', {}), { stage: 'hg_monthly_trial', src: 'hard_gate' });
  assert.equal(hardGateOfferEvent('annual', true, 'web', {}), null);
});

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

type Control = ReactElement<{ children?: ReactNode; className?: string; onClick?: () => Promise<void> }>;
function findCta(node: ReactNode): Control | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Control['props']>(child)) continue;
    if (child.type === 'button' && child.props.className === 'cta') return child;
    const found = findCta(child.props.children);
    if (found) return found;
  }
}

test('실제 관문 CTA → 표시 패키지 → SDK 응답. 구매 전 조회를 빼고 취소 구간만 한 번 센다', async t => {
  const events: string[] = [];
  const details: unknown[] = [];
  const track = (stage: string, { src }: { src: string }) => events.push(`${stage}/${src}`);
  mockModule('../src/lib/app/funnelBeacon', { trackFunnel: track });
  mockModule('../src/lib/app/funnel', {
    trackFunnel: track,
    trackFunnelOutcome: (kind: 'buy', result: Parameters<typeof outcomeStage>[1], src: string, detail: unknown) => { details.push(detail); track(outcomeStage(kind, result)!.stage, { src }); },
  });
  mockModule('../src/config/iap', { ...require('../src/config/iap'), IAP_LIVE: true, RC_API_KEY_ANDROID: 'unused' });
  const cap = { isNativePlatform: () => true, getPlatform: () => 'android' };
  Object.assign(globalThis, { window: { Capacitor: cap, location: { pathname: '/ko/app-view' } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  mockModule('@capacitor/core', { Capacitor: cap });
  mockModule('next/navigation', { useRouter: () => ({}) });
  mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
  mockModule('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
  require.extensions['.css'] = mod => { mod.exports = { cta: 'cta' }; };

  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let duration = 0;
  let cancel = true;
  let purchases = 0;
  function makePackage(plan: 'annual' | 'monthly', option: typeof free | typeof base) {
    return { packageType: plan.toUpperCase(), product: {
      identifier: plan, currencyCode: 'INR', priceString: 'mock-price', defaultOption: option, subscriptionOptions: [option],
    } };
  }
  let pkg = makePackage('annual', free);
  mockModule('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: {
    setLogLevel() {}, configure() {},
    getOfferings: async () => ({ current: { availablePackages: [pkg] } }),
    invalidateCustomerInfoCache() {},
    getCustomerInfo: async () => { now += 3000; return { customerInfo: {} }; },
    purchasePackage: async ({ aPackage }: { aPackage: unknown }) => {
      assert.equal(aPackage, pkg);
      purchases++;
      now += duration;
      throw cancel ? { code: '1', data: { userCancelled: true } } : { code: '11' };
    },
  } });
  const { getProOffers } = require('../src/services/revenueCat') as typeof import('../src/services/revenueCat');
  const { ProPaywall } = require('../src/components/app/ProPaywall') as typeof import('../src/components/app/ProPaywall');
  for (const [plan, option, ms, hardGate, isCancel, shown, bucket] of [
    ['annual', free, 1999, true, true, 'hg_annual_trial/hg_opt_trial', 'hg_cancel_lt2'],
    ['monthly', base, 2000, true, true, 'hg_monthly_price/hg_opt_base_none', 'hg_cancel_2to10'],
    ['monthly', free, 10000, true, true, 'hg_monthly_trial/hg_opt_trial', 'hg_cancel_2to10'],
    ['annual', base, 10001, true, true, 'hg_annual_price/hg_opt_base_none', 'hg_cancel_gt10'],
    ['annual', free, 10, true, false, 'hg_annual_trial/hg_opt_trial', null],
    ['monthly', free, 10, false, true, null, null],
  ] as const) {
    events.length = 0;
    const previous = purchases;
    pkg = makePackage(plan, option);
    duration = ms;
    cancel = isCancel;
    const offers = await getProOffers();
    const src = hardGate ? 'hard_gate' : 'first_run';
    let cta: Control | undefined;
    const html = renderToStaticMarkup(createElement(function Probe() {
      const tree = ProPaywall({ locale: 'ko', offers, hardGate, src, trialHead: true, annualTrialDefault: true, onClose() {} });
      cta = findCta(tree);
      return tree;
    }));
    assert.equal(html.includes('7일 무료로 시작'), option === free);
    assert.ok(cta?.props.onClick);
    await cta.props.onClick();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(purchases, previous + 1);
    assert.deepEqual(details.pop(), { plan, trial: option === free ? 1 : 0, locale: 'ko', currency: 'INR', arm: undefined });
    assert.deepEqual(events.filter(e => e.startsWith('hg_')).sort(), [shown, bucket && `${bucket}/hard_gate`].filter(Boolean).sort());
    assert.deepEqual(events.filter(e => e.startsWith('buy_')), [`${isCancel ? 'buy_cancel' : 'buy_err'}/${src}`]);
  }
});
