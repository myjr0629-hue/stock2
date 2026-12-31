import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gateFreePath } from '../src/lib/app/hardGate';

test('관문은 약관·개인정보·2026 성적표만 비켜 간다', () => {
  for (const l of ['ko', 'en', 'ja']) {
    for (const p of ['terms', 'privacy', 'year', 'year/']) assert.equal(gateFreePath(`/${l}/app-view/${p}`), true, p);
    for (const p of ['dash', 'cmd', 'watchlist', 'today', 'earnings', 'year-x', 'year/x']) assert.equal(gateFreePath(`/${l}/app-view/${p}`), false, p);
  }
  assert.equal(gateFreePath(null), false);
});
test('두 관문이 같은 목록을 쓴다', () => {
  const s = readFileSync('src/components/app/AppFirstRunOnboarding.tsx', 'utf8');
  assert.match(s, /const legalDoc = gateFreePath\(pathname\);/);
  assert.match(s, /<ExistingHardGate locale=\{locale\} documentRoute=\{legalDoc\}/);
  assert.match(s, /<div hidden=\{legalDoc\} data-hard-gate=\{legalDoc \? undefined : ''\}>/);
});
