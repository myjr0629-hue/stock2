import assert from 'node:assert/strict';
import { test } from 'node:test';
import { insert, normalize } from '../src/lib/rcCohort/core';
import { comebackWebhookAction } from '../src/lib/push/comebackPush';
import { promoYearFromWebhook, promoYearRefundFromWebhook } from '../src/lib/promoYear/core';
import { summarize } from '../scripts/rc-cohort.mjs';
import { dailyTrials, trialStarts } from '../scripts/rc-trial-t24.mjs';

const at = Date.UTC(2026, 11, 24), day = 86400_000;
const event = (extra: object) => ({ event: { id: 'e' + JSON.stringify(extra), app_user_id: 'u', original_transaction_id: 't', event_timestamp_ms: at + 1000,
  product_id: 'monthly', store: 'APP_STORE', environment: 'PRODUCTION', ...extra } });

test('가격 인상 동의 두 이벤트는 원장에만 남고 푸시·이용권·체험 집계를 바꾸지 않는다', async () => {
  const start = normalize(event({ type: 'INITIAL_PURCHASE', period_type: 'TRIAL', purchased_at_ms: at, expiration_at_ms: at + day * 7, offer_code: null }), 's');
  assert.ok(start && start !== 'ignore');
  const args = ['2026-12-24', '2026-12-25'] as const, now = at + day * 2;
  const logs = [start.event];
  for (const type of ['PRICE_INCREASE_CONSENT_REQUIRED', 'PRICE_INCREASE_CONSENT_APPROVED']) {
    const body = event({ type });
    const item = normalize(body, 's');
    assert.ok(item && item !== 'ignore');
    assert.deepEqual([item.event.type, item.event.period, item.event.purchased, item.event.expires], [type, 'OTHER', null, null]);
    let counted: unknown;
    await insert({ eval: async (_s, _k, a) => { counted = a[2]; return 1; } }, item, at);
    assert.equal(counted, type);
    assert.equal(comebackWebhookAction(body), null);
    assert.equal(promoYearFromWebhook(body), null);
    assert.equal(promoYearRefundFromWebhook(body), null);
    logs.push(item.event);
  }
  assert.deepEqual(summarize(logs, ...args, now), summarize([start.event], ...args, now));
  assert.deepEqual(dailyTrials(logs, ...args, [], now), dailyTrials([start.event], ...args, [], now));
  assert.deepEqual(trialStarts(logs, ...args, [], now), trialStarts([start.event], ...args, [], now));
});

test('결제 실패 이벤트는 원장에만 남고 체험 시작·전환·해지·푸시를 바꾸지 않는다', () => {
  const trial = { period_type: 'TRIAL', purchased_at_ms: at, expiration_at_ms: at + day * 7 };
  const start = normalize(event({ type: 'INITIAL_PURCHASE', offer_code: null, ...trial }), 's');
  const body = event({ type: 'BILLING_ISSUE', ...trial, grace_period_expiration_at_ms: at + day * 14 });
  const item = normalize(body, 's');
  assert.ok(start && start !== 'ignore' && item && item !== 'ignore');
  assert.deepEqual([item.event.type, item.event.period, item.event.expires, item.event.reason], ['BILLING_ISSUE', 'TRIAL', at + day * 7, null]);
  assert.equal(comebackWebhookAction(body), null);
  assert.equal(promoYearFromWebhook(body), null);
  assert.equal(promoYearRefundFromWebhook(body), null);
  const args = ['2026-12-24', '2026-12-25'] as const, now = at + day * 9;
  assert.deepEqual(summarize([start.event, item.event], ...args, now), summarize([start.event], ...args, now));
});
