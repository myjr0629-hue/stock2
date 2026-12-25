// 맥스페인 설명의 숫자 예시가 실제 계산과 같은지 — 세 언어 모두
import assert from 'node:assert/strict';
import { CONCEPTS } from '../src/lib/seo/concepts';

const strikes = [90, 100, 110], calls = [100, 200, 300], puts = [300, 200, 100];
const payout = strikes.map((s) => strikes.reduce((sum, k, i) => sum + 100 * (calls[i] * Math.max(0, s - k) + puts[i] * Math.max(0, k - s)), 0));
assert.deepEqual(payout, [400000, 200000, 400000]);
for (const l of ['en', 'ko', 'ja'] as const) {
  const c = CONCEPTS[l]['max-pain'];
  const p = c.sections[1].p;
  assert.deepEqual((p.match(/\$\d00,000/g) ?? []), ['$400,000', '$200,000', '$400,000'], l);
  assert.ok(c.title.length <= 60 && c.desc.length <= 185, `${l} ${c.title.length} ${c.desc.length}`);
}
console.log('맥스페인 예시 계산·길이 통과');
