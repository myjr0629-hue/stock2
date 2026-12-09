import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expiredOfferEligible, gateOfferEligible } from '../src/lib/app/expiredOffer';

// 12/10 관문 검토 ④: 체험 이력이 있는 고객은 기존 만료 할인 판정과 같아야 한다(결제 문제 기록 등).
const trial = (extra: object) => ({
  entitlements: { active: {}, all: { pro: { isActive: false, periodType: 'TRIAL', willRenew: false, isSandbox: false, productIdentifier: 'monthly', ...extra } } },
  activeSubscriptions: [], allPurchasedProductIdentifiers: ['monthly'], nonSubscriptionTransactions: [],
});
test('trial history → same verdict as expiredOfferEligible', () => {
  for (const info of [trial({}), trial({ billingIssueDetectedAt: '2026-12-01T00:00:00Z' }), trial({ willRenew: true }), trial({ isSandbox: true })]) {
    assert.equal(gateOfferEligible(info as any), expiredOfferEligible(info as any));
  }
});
test('never purchased → eligible; any purchase → not', () => {
  const clean = { entitlements: { active: {}, all: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
  assert.equal(gateOfferEligible(clean as any), true);
  assert.equal(gateOfferEligible({ ...clean, allPurchasedProductIdentifiers: ['lifetime'] } as any), false);
});
