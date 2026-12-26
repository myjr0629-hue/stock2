// 저장된 AI 글의 Gamma Flip 숫자 교정(12/27) — 카드와 같은 값, 그 밖의 글자는 그대로
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignGammaFlipText as fix, alignVerdictFlip } from '../src/services/guardian/gammaFlipText';
const D = 'NEG_TO_POS';
const cases: [string, string][] = [
    ['Below the 7,370 gamma flip, the same dealers have to sell instead of buy.', 'Below the 7,400 gamma flip, the same dealers have to sell instead of buy.'],
    ['7,370 Gamma Flip 아래에서는 같은 딜러가 매도로 바뀐다.', '7,400 Gamma Flip 아래에서는 같은 딜러가 매도로 바뀐다.'],
    ['7,370のGamma Flipを下回ると、向きが反転します。', '7,400のGamma Flipを下回ると、向きが反転します。'],
    ['The next test is the S&P 500 options Gamma Flip at 7370: below it hedging amplifies swings.', 'The next test is the S&P 500 options Gamma Flip at 7400: below it hedging amplifies swings.'],
    ['다음 분기점은 S&P 500 옵션의 Gamma Flip 7370으로, 아래에서는 커집니다.', '다음 분기점은 S&P 500 옵션의 Gamma Flip 7400으로, 아래에서는 커집니다.'],
    ['次の分岐点はS&P 500オプションのGamma Flip 7370で、下では増幅します。', '次の分岐点はS&P 500オプションのGamma Flip 7400で、下では増幅します。'],
];
for (const [before, after] of cases) {
    assert.equal(fix(before, 7400, D), after);
    assert.equal(fix(after, 7400, D), after, '같은 값(정규장에 막 만든 글)은 그대로');
    assert.equal(fix(before, null, D), before); assert.equal(fix(before, 7400, null), before); assert.equal(fix(before, 7400, 'POS_TO_NEG'), before);
}
// 다른 숫자는 건드리지 않는다
for (const s of ['Put floor 6,500 and call wall 7,750 hold; RLSI 47.', 'Gamma Flip sits 1.2% away; call wall 7,750.', 'On 12/24 the gamma flip held.',
    'S&P 500 7,402 is above support 6,500.', 'Gamma flip in 2026 was rare.', 'Gamma Flip 0.5% below', '감마 전환 이후 6,500 지지']) assert.equal(fix(s, 7400, D), s, s);
const v = { gammaInsight: cases[0][0], realityInsight: cases[3][1], description: 'gamma flip 7,370' };
const out = alignVerdictFlip(v, { gammaFlipPoint: 7400, flipDirection: D });
assert.equal(out.gammaInsight, cases[0][1]); assert.equal(out.realityInsight, v.realityInsight); assert.equal(out.description, v.description);
assert.equal(alignVerdictFlip(out, { gammaFlipPoint: 7400, flipDirection: D }), out); assert.equal(alignVerdictFlip(v, null), v);
// 출구에 연결돼 있다: 검사(repairVerdictTexts) «뒤»라 탈락을 만들 수 없다
const src = fs.readFileSync('src/services/guardian/unifiedDataStream.ts', 'utf8');
assert.ok(src.indexOf('alignVerdictFlip(checked, context.gammaShield)') > src.indexOf("repairVerdictTexts(context.verdict, locale, 'snapshot'"));
console.log('gammaFlipText1227 ok');
