import test from 'node:test';
import assert from 'node:assert/strict';
import { tacticalIndexReasons } from '../src/lib/ai/tacticalPrompt';

const prompt = (nasdaq: number, spx: number) => `SESSION: REG\nINDEX_FACTS: ${JSON.stringify([
    { id: 'nasdaq', kind: 'spot', chgPct: nasdaq, sessionDate: '2026-12-29' },
    { id: 'spx', kind: 'spot', chgPct: spx, sessionDate: '2026-12-29' },
])}`;
// 2026-12-29 정규장에서 실제로 떨어진 문장의 첫 문장
const SAME = [
    'In regular trading now, the Nasdaq Composite and S&P 500 are each down 0.2% versus the previous close.',
    '지금 정규장에서 나스닥 종합과 S&P 500은 전 거래일 종가 대비 각각 0.2% 하락 중입니다.',
    '지금 정규장에서 나스닥 종합과 S&P 500은 각각 전 거래일 종가 대비 0.2% 하락 중입니다.',
    '現在の通常取引で、ナスダック総合とS&P 500はともに前営業日終値比0.2%下落中です。',
    '現在の通常取引中、ナスダック総合とS&P 500は前営業日終値比でそれぞれ0.2%下落中です。',
];

test('이름을 이어 쓰고 숫자를 한 번 쓴 문장은 두 값이 모두 맞으면 통과', () => {
    for (const s of SAME) assert.deepEqual(tacticalIndexReasons(s, prompt(-0.21, -0.18)), [], s);
});
test('두 지수 가운데 하나라도 값이 다르면 떨어진다', () => {
    for (const s of SAME) {
        assert.ok(tacticalIndexReasons(s, prompt(-0.52, -0.18)).includes('tactical:index-value'), s);
        assert.ok(tacticalIndexReasons(s, prompt(-0.21, -0.61)).includes('tactical:index-value'), s);
    }
});
test('한 지수의 방향이 반대면 떨어진다', () => {
    for (const s of SAME) assert.ok(tacticalIndexReasons(s, prompt(0.21, -0.18)).includes('tactical:index-direction'), s);
});
test('숫자가 둘인 «respectively» 문장과 숫자 없는 문장은 예전처럼 떨어진다', () => {
    assert.ok(tacticalIndexReasons('In regular trading, the Nasdaq Composite and S&P 500 are down 0.2% and 0.6%, respectively.', prompt(-0.21, -0.61)).length > 0);
    assert.ok(tacticalIndexReasons('In regular trading, the Nasdaq Composite and S&P 500 are both down.', prompt(-0.21, -0.18)).includes('tactical:index-change-required'));
});
test('다른 지표의 퍼센트를 지수 값으로 빌리지 않는다', () => {
    assert.ok(tacticalIndexReasons('In regular trading, the Nasdaq Composite and S&P 500 are down, with the 10-year Treasury yield at 5.06%.', prompt(-0.21, -0.18)).includes('tactical:index-change-required'));
});
