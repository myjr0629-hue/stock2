import test from 'node:test';
import assert from 'node:assert/strict';
import { anyPaywallMounted, paywallMounted, resetPaywallPresenceForTest } from '@/lib/app/paywallPresence';

test('★12/18 결제 화면 붙음 수 — 두 번 풀어도 음수가 되지 않는다', () => {
  resetPaywallPresenceForTest();
  assert.equal(anyPaywallMounted(), false);
  const a = paywallMounted();
  const b = paywallMounted();
  assert.equal(anyPaywallMounted(), true);
  a(); a();
  assert.equal(anyPaywallMounted(), true);
  b();
  assert.equal(anyPaywallMounted(), false);
});
