// 폰 웹 «앱으로 무료 시작» 띠 — 링크가 없던 화면에만 뜨고, 자체 설치 버튼이 있는 화면에는 안 뜬다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
for (const [p, e] of [['../src/i18n/routing', { Link: () => null, usePathname: () => '/' }], ['../src/contexts/TierContext', { useTier: () => ({}) }]] as const) {
  const id = require.resolve(p); require.cache[id] = { id, filename: id, loaded: true, exports: e } as NodeModule;
}
const { phoneAppHref } = require('../src/components/landing/StickyFoundingBar') as typeof import('../src/components/landing/StickyFoundingBar');

test('홈은 예전 태그 그대로', () => {
  for (const p of ['/', '/ko', '/en/', '/ja']) assert.equal(phoneAppHref(p), '/app?from=home_sticky');
});
test('아래 메뉴 화면마다 자기 태그(영문·숫자·밑줄 40자 이하)', () => {
  assert.equal(phoneAppHref('/dashboard'), '/app?from=web_dashboard_sticky');
  assert.equal(phoneAppHref('/ja/intel-guardian/'), '/app?from=web_intel_guardian_sticky');
  for (const p of ['dashboard', 'flow', 'intel', 'intel-guardian', 'portfolio', 'watchlist', 'login'])
    assert.match(phoneAppHref(`/en/${p}`)!, /^\/app\?from=[a-z0-9_]{1,40}$/);
});
test('자체 설치 버튼이 있는 화면·결제·모르는 주소는 그대로 없음', () => {
  for (const p of ['/flow/NVDA', '/ticker', '/earnings', '/earnings/NVDA', '/pricing', '/why/NVDA', '/enterprise', '/signup', null, undefined]) assert.equal(phoneAppHref(p), null);
});
