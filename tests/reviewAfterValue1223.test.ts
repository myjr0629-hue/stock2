import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_SESSION_REVIEW, hasReadValue, isTabScreen, noteScreenLeft, VALUE_READ_MS } from '../src/lib/app/reviewMoments';

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

test('종목·분석을 15초 넘게 본 뒤에만 «읽었다»', () => {
  const s = store();
  assert.equal(noteScreenLeft(s, '/ko/app-view/cmd', VALUE_READ_MS - 1), false);
  assert.equal(noteScreenLeft(s, '/ko/app-view/dash', 60_000), false);
  assert.equal(noteScreenLeft(s, '/ko/app-view/settings', 60_000), false);
  assert.equal(noteScreenLeft(s, null, 60_000), false);
  assert.equal(noteScreenLeft(s, '/ko/app-view/intel', NaN), false);
  assert.equal(hasReadValue(s), false);
  assert.equal(noteScreenLeft(s, '/en/app-view/flow/', VALUE_READ_MS), true);
  assert.equal(hasReadValue(s), true);
});

test('저장소를 못 쓰면 묻지 않는다', () => {
  const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
  assert.equal(noteScreenLeft(broken, '/ko/app-view/cmd', 60_000), false);
  assert.equal(hasReadValue(broken), false);
  assert.equal(hasReadValue(null), false);
});

test('하단 탭 화면 판정·세션은 세기만 한다', () => {
  for (const s of ['dash', 'guardian', 'cmd', 'flow', 'intel']) assert.equal(isTabScreen(`/ja/app-view/${s}`), true, s);
  for (const s of ['dashboard', 'settings', 'onboarding', 'paywall', 'today', 'terms']) assert.equal(isTabScreen(`/ja/app-view/${s}`), false, s);
  assert.equal(isTabScreen(null), false);
  assert.deepEqual(APP_SESSION_REVIEW.milestones, []);
});
