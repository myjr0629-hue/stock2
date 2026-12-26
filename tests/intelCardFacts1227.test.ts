import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { calculateWhaleIndex, whaleIndexOrNull } from '../src/services/alphaEngine';
import { measuredWhale } from '../src/components/intel/sectorCardFacts';

const NP = [null, undefined, NaN, 0, 5e4, -5e4, 2e5, -2e5, 3e6, -3e6, 8e6, -8e6, 2e7, -2e7, 9e7, -9e7];
const GEX = [null, 0, 5e5, -5e5, 5e6, -5e6, 6e7, -6e7];
const DP = [null, 20, 35, 50, 65];
const SIDES: Array<[number | null, number | null]> = [[null, null], [60, 40], [35, 65]];

// ① 재료가 있으면 두 함수가 같다(정규장 포함) · 없으면 null. 원래 함수는 언제나 숫자 — 점수·순위 재료는 그대로다
let compared = 0;
for (const np of NP) for (const g of GEX) for (const dp of DP) for (const [b, s] of SIDES) {
    const base = calculateWhaleIndex(g, dp, null, np, b, s);
    assert.equal(typeof base, 'number');
    const shown = whaleIndexOrNull(g, dp, null, np, b, s);
    const has = (b != null && s != null) || !!np;
    if (has) { assert.equal(shown, base); compared++; } else assert.equal(shown, null);
}
assert.ok(compared > 1000);

// ② calculateWhaleIndex·calculateAlphaScore 의 본문이 기준 커밋과 글자까지 같다 → 점수·순위 불변
{
    const body = (src: string, name: string) => {
        const i = src.indexOf(`export function ${name}(`);
        assert.ok(i >= 0, name);
        return src.slice(i, src.indexOf('\n}\n', i) + 3);
    };
    const now = require('node:fs').readFileSync('src/services/alphaEngine.ts', 'utf8');
    let before = '';
    try { before = execFileSync('git', ['show', '4c20779b4:src/services/alphaEngine.ts'], { encoding: 'utf8', maxBuffer: 1 << 26 }); } catch { /* 얕은 복제에는 기준 커밋이 없다 */ }
    if (before) for (const n of ['calculateWhaleIndex', 'calculateAlphaScore']) assert.equal(body(now, n), body(before, n), n);
}

// ③ 화면: 순 프리미엄이 없거나 0 인 50 은 «—»(null), 있으면 그대로
assert.equal(measuredWhale({ whaleIndex: 50, netPremium: null }), null);
assert.equal(measuredWhale({ whaleIndex: 50, netPremium: 0 }), null);
assert.equal(measuredWhale({ whaleIndex: 50, netPremium: 0, missingFields: ['netPremium'] }), null);
assert.equal(measuredWhale({ whaleIndex: null, netPremium: 1e6 }), null);
assert.equal(measuredWhale({ whaleIndex: 50, netPremium: 2141 }), 50);   // 순 프리미엄이 작아 «정말 중립»
assert.equal(measuredWhale({ whaleIndex: 80, netPremium: 3e7 }), 80);

console.log(`intelCardFacts1227 ok (${compared} combos)`);
