import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pivotLevels } from '../src/lib/app/pivotLevels';

// ① 고가 ≥ 기준가 ≥ 저가이면 S3 ≤ S2 ≤ S1 ≤ PP ≤ R1 ≤ R2 ≤ R3 — 종가가 고가·저가에 붙은 날도
for (const [h, l, p] of [[143.6, 139.9, 141.83], [143.6, 139.9, 143.6], [143.6, 139.9, 139.9], [100, 100, 100], [512.3, 480.1, 499]]) {
    const v = pivotLevels(h, l, p);
    const order = [v.s3, v.s2, v.s1, v.pp, v.r1, v.r2, v.r3];
    for (let i = 1; i < order.length; i++) assert.ok(order[i] >= order[i - 1] - 1e-9, `${h}/${l}/${p}: ${order}`);
    assert.ok(v.s3 <= l + 1e-9, 'S3 는 저가 아래');
}
// ② S3 를 뺀 여섯 값은 수리 전 식 그대로(정규장 입력에서 결과가 같다)
for (let i = 0; i < 200; i++) {
    const l = 50 + i * 1.7, h = l + 0.3 + (i % 13), p = l + (h - l) * ((i % 11) / 10), pp = (h + l + p) / 3;
    const v = pivotLevels(h, l, p);
    assert.deepEqual([v.pp, v.r1, v.s1, v.r2, v.s2, v.r3], [pp, 2 * pp - l, 2 * pp - h, pp + (h - l), pp - (h - l), h + 2 * (pp - l)]);
}

const cmd = readFileSync(join(__dirname, '../src/app/[locale]/app-view/cmd/page.tsx'), 'utf8');
assert.ok(cmd.includes('pivotLevels(high, low, price)'));
console.log('pivotLevels1227 ok');
