import assert from 'node:assert/strict';
import { maxPainGapPct } from '../src/lib/app/maxPainGap';
import { distPct, fmtDistPct } from '../src/lib/app/watchlistAiLine';

// 커맨드의 거리 = 내 종목 한 줄의 거리(분모 현재가) — 정규장·시간외 어느 가격이든
for (const [p, m] of [[141.83, 135], [130.87, 141], [450.2, 445], [15.02, 15], [1062.49, 1100]]) {
    assert.equal(fmtDistPct(Math.abs(maxPainGapPct(p, m)!)), fmtDistPct(distPct(p, m)));
    assert.equal(Math.sign(maxPainGapPct(p, m)!), Math.sign(p - m), '부호는 예전과 같다(위 +, 아래 −)');
}
assert.equal(maxPainGapPct(141.83, 135)!.toFixed(2), '4.82');
for (const bad of [0, -1, null, undefined, NaN]) { assert.equal(maxPainGapPct(bad, 100), null); assert.equal(maxPainGapPct(100, bad), null); }
console.log('maxPainGap1227 ok');
