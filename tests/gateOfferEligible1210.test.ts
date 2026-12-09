import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expiredOfferEligible, gateOfferEligible } from '../src/lib/app/expiredOffer';
import { PRO_MONTHLY_PRODUCT_ID } from '../src/config/iap';

// 12/10 관문 검토 ④: 체험 이력이 있는 고객은 기존 만료 할인 판정과 같아야 한다(결제 문제 기록 등).
const trial = (extra: object) => ({
  entitlements: { active: {}, all: { pro: { isActive: false, periodType: 'TRIAL', willRenew: false, isSandbox: false, productIdentifier: PRO_MONTHLY_PRODUCT_ID, store: 'PLAY_STORE', originalPurchaseDate: '2026-12-01T00:00:00Z', latestPurchaseDate: '2026-12-01T00:00:00Z', ...extra } } },
  activeSubscriptions: [], allPurchasedProductIdentifiers: [PRO_MONTHLY_PRODUCT_ID], nonSubscriptionTransactions: [],
});
test('trial history → same verdict as expiredOfferEligible', () => {
  for (const info of [trial({}), trial({ willRenew: true }), trial({ isSandbox: true })]) {
    assert.equal(gateOfferEligible(info as any), expiredOfferEligible(info as any));
  }
  assert.equal(gateOfferEligible(trial({}) as any), true);
  // 기존 만료 화면이 빼는 경우는 관문도 뺀다(관문 12100137 ②)
  for (const extra of [{ billingIssueDetectedAt: '2026-12-01T00:00:00Z' }, { ownershipType: 'FAMILY_SHARED' }, { store: 'APP_STORE' }]) {
    assert.equal(gateOfferEligible(trial(extra) as any), false, JSON.stringify(extra));
  }
});
test('never purchased → eligible; any purchase → not', () => {
  const clean = { entitlements: { active: {}, all: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
  assert.equal(gateOfferEligible(clean as any), true);
  assert.equal(gateOfferEligible({ ...clean, allPurchasedProductIdentifiers: ['lifetime'] } as any), false);
});
