// 가디언 표시 수리(12/27) — 정규장 형태 입력에서 그대로인 것까지
import assert from 'node:assert/strict';
import { signedPct } from '../src/components/guardian/signedPct';
import { percentileLabels } from '../src/components/guardian/GravityGauge';

// 부호는 반올림 뒤
assert.equal(signedPct(-0.027), '0.0%'); assert.equal(signedPct(0.027), '0.0%'); assert.equal(signedPct(0), '0.0%');
assert.equal(signedPct(null), '—'); assert.equal(signedPct(NaN), '—');
// 반올림해도 0 이 아닌 값은 옛 식과 글자까지 같다
for (let v = -20; v <= 20; v += 0.137) {
    const old = `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
    if (Number(v.toFixed(1)) !== 0) assert.equal(signedPct(v), old, String(v));
}

// 분위 이름표: 벌어져 있으면 네 개 그대로, 겹치면 한 자리에 하나
const wide = [{ label: 'P95', y: 8 }, { label: 'P75', y: 20 }, { label: 'P25', y: 34 }, { label: 'P5', y: 48 }];
assert.deepEqual(percentileLabels(wide), wide);
assert.deepEqual(percentileLabels(wide.map(l => ({ ...l, y: 28 }))), [{ label: 'P95–P5', y: 28 }]);
assert.deepEqual(percentileLabels([{ label: 'P95', y: 8 }, { label: 'P75', y: 9 }, { label: 'P25', y: 40 }, { label: 'P5', y: 41 }]).map(l => l.label), ['P95–P75', 'P25–P5']);
console.log('guardianDisplay1227 ok');
