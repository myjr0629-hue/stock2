import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/lib/rcCohort/core';

const base = { id: 'evt1', type: 'INITIAL_PURCHASE', app_user_id: 'u1', event_timestamp_ms: 1797700000000, purchased_at_ms: 1797700000000, expiration_at_ms: 1798300000000, period_type: 'TRIAL', environment: 'PRODUCTION', original_transaction_id: 't1', offer_code: null };

test('스토어·국가·상품·통화를 형식 검사 뒤 저장한다', () => {
  const r = normalize({ event: { ...base, store: 'PLAY_STORE', country_code: 'KR', product_id: 'signum_pro_monthly:monthly', currency: 'KRW' } }, 's');
  assert.ok(r && r !== 'ignore');
  assert.equal(r.event.store, 'PLAY_STORE');
  assert.equal(r.event.country, 'KR');
  assert.equal(r.event.product, 'signum_pro_monthly:monthly');
  assert.equal(r.event.currency, 'KRW');
});

test('형식이 이상하면 해당 칸을 저장하지 않는다', () => {
  const r = normalize({ event: { ...base, store: 'EVIL', country_code: 'kor', product_id: 'a b<script>', currency: 'won' } }, 's');
  assert.ok(r && r !== 'ignore');
  assert.equal(r.event.store, undefined);
  assert.equal(r.event.country, undefined);
  assert.equal(r.event.product, undefined);
  assert.equal(r.event.currency, undefined);
});

test('없으면 기존 모양 그대로', () => {
  const r = normalize({ event: { ...base } }, 's');
  assert.ok(r && r !== 'ignore');
  assert.equal('store' in r.event, false);
  assert.equal('country' in r.event, false);
});
