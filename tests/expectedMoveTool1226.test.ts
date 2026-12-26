import assert from 'node:assert/strict';
import { EM_COPY, EM_EXAMPLE, ivMove, straddleMove } from '../src/lib/seo/expectedMoveTool';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';

const a = straddleMove(200, 6, 5)!;
assert.deepEqual([a.move, a.low, a.high], [11, 189, 211]); assert.ok(Math.abs(a.pct - 5.5) < 1e-9);
const b = ivMove(100, 40, 365)!;
assert.ok(Math.abs(b.move - 40) < 1e-9);
assert.ok(Math.abs(ivMove(100, 40, 30)!.move - 11.4676) < 1e-3);
assert.equal(ivMove(10, 300, 365)!.low, 0); // 주가는 0 아래로 가지 않는다
for (const bad of [0, -1, NaN, Infinity]) {
  assert.equal(straddleMove(bad, 1, 1), null); assert.equal(straddleMove(1, bad, 1), null); assert.equal(straddleMove(1, 1, bad), null);
  assert.equal(ivMove(1, bad, 1), null); assert.equal(ivMove(1, 1, bad), null);
}
// 화면의 예시 숫자는 «합 ≈ 1표준편차의 80%» 설명과 맞아야 한다
const x = Object.fromEntries(Object.entries(EM_EXAMPLE).map(([k, v]) => [k, Number(v)]));
const ratio = straddleMove(x.price, x.call, x.put)!.move / ivMove(x.price, x.iv, x.days)!.move;
assert.ok(ratio > 0.77 && ratio < 0.82, String(ratio));
assert.ok((PV_GROUPS as readonly string[]).includes('tools'));
for (const l of ['en', 'ko', 'ja'] as const) { const c = EM_COPY[l]; assert.ok(c.title.length <= 60 && c.desc.length <= 170); assert.equal(c.faq.length, 4); }
console.log('✓ expected move tool');
