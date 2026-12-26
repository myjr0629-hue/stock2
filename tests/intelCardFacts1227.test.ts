import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { calculateWhaleIndex, whaleIndexOrNull } from '../src/services/alphaEngine';
import { measuredWhale, pickLeadStock } from '../src/components/intel/sectorCardFacts';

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

// ④ 주도 종목 — 오른 섹터에서 내린 종목이 뽑히지 않는다
const row = (ticker: string, changePct: number | null, alphaScore: number | null = null) => ({ ticker, changePct, alphaScore });
const physical = [row('SERV', 6.13), row('SYM', 1.34), row('RKLB', -1.66), row('TER', -2.67)];
assert.equal(pickLeadStock(physical, 0.27)?.ticker, 'SERV');
assert.equal(pickLeadStock([row('SERV', 6.13, 25), row('SYM', 1.34, 35), row('TER', -2.67, 44)], 1.6)?.ticker, 'SYM');   // 점수가 있어도 하락 종목은 제외
assert.equal(pickLeadStock([row('LUNR', -0.3), row('ASTS', -2.56), row('AXON', 3.92)], -0.4)?.ticker, 'ASTS');         // 내린 섹터는 가장 많이 내린 종목
assert.equal(pickLeadStock([], 1), null);
assert.equal(pickLeadStock([row('A', null), row('B', null)], null)?.ticker, 'A');

// ⑤ 정규장 형태: 점수 1위가 섹터와 같은 방향이면 예전 기준과 결과가 같다
const legacy = (q: ReturnType<typeof row>[]) => [...q].sort((a, b) => ((b.alphaScore || 0) - (a.alphaScore || 0)) || (Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0)))[0];
const live = [row('NVDA', 1.2, 71), row('MSFT', 0.4, 66), row('TSLA', -2.1, 48), row('AAPL', 0.8, 71)];
assert.equal(pickLeadStock(live, 0.6), legacy(live));
assert.equal(pickLeadStock(live, null), legacy(live));
console.log(`intelCardFacts1227 ok (${compared} combos)`);
