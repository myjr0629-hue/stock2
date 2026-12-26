/** 괴리 판정은 이야기마다 하나 — ko/en/ja 가 같은 결과. 네트워크·저장소 접근 없음. */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { firstVerdict, moneyMoodOf, pulseOf, shareVerdicts } from '../src/app/api/undercurrent/verdict';

// 운영 저장본(12/26, 같은 이야기 12개)의 수치와 언어별 AI 판정: [티커, 포지션 풋÷콜, 거래량 콜÷풋, 신규 방향, ko, en, ja, 영어 카드의 moneyMood]
const REAL: Array<[string, number | null, number, 'call' | 'put', number, number, number, string]> = [
  ['MSFT', 0.46, 2.31, 'put', 0, 0, 0, 'neutral'], ['META', 0.78, 1.36, 'put', 0, 0, 0, 'neutral'],
  ['AMZN', 0.64, 2.16, 'put', 0, 0, 0, 'neutral'], ['GOOGL', 0.4, 2.58, 'call', 0, 0, 0, 'bullish'],
  ['INTC', null, 4.31, 'call', 0, 1, 1, 'bullish'], ['NFLX', 0.8, 3.17, 'call', 0, 0, 0, 'bullish'],
  ['DIS', 0.81, 3.09, 'call', 0, 0, 0, 'bullish'], ['PLTR', 1.06, 2.74, 'call', 0, 0, 0, 'bullish'],
  ['SMCI', 0.94, 7.39, 'call', 0, 1, 1, 'bullish'], ['NVDA', 0.57, 2.3, 'put', 0, 0, 0, 'neutral'],
  ['MSTR', 0.79, 2.5, 'call', 0, 1, 1, 'bullish'], ['MU', 0.88, 1.68, 'call', 0, 0, 0, 'bullish'],
];
const cardsOf = (lang: 0 | 1 | 2) => REAL.map(([ticker, oiPcr, volumePcr, newOiSide, ...v]) => ({
  ticker, url: `u/${ticker}`, publishedAt: 'p', hasMoneyData: true, money: { oiPcr, volumePcr, newOiSide },
  moneyMood: 'bullish', divergence: v[lang] === 1,
}));

test('세 언어가 같은 괴리·같은 분위기·같은 집계를 낸다(실제 출력: 0·3·3 → 3·3·3)', () => {
  const all = [cardsOf(0), cardsOf(1), cardsOf(2)];
  const out = all.map((_, i) => {
    const cards = structuredClone(all[i]);
    shareVerdicts(cards, all.filter((_, k) => k !== i));
    return { verdicts: cards.map((c) => [c.ticker, c.divergence, c.moneyMood]), pulse: pulseOf(cards) };
  });
  assert.deepEqual(out[0], out[1]);
  assert.deepEqual(out[1], out[2]);
  assert.equal(out[0].pulse.divergences, 3);
  assert.deepEqual(out[0].verdicts.map((v) => v[2]), REAL.map((r) => r[7]), '계산한 방향 = 영어 카드의 방향 12/12');
});
test('다른 언어 저장본이 없거나 다른 이야기면 이 언어 판정만 쓴다', () => {
  for (const siblings of [[], [null, undefined], [cardsOf(1).map((c) => ({ ...c, url: 'other' }))]]) {
    const cards = cardsOf(2);
    shareVerdicts(cards, siblings);
    assert.equal(cards.filter((c) => c.divergence).length, 3);
  }
});
test('다시 생성해도 같은 이야기의 판정은 뒤집히지 않는다 · 이야기나 돈의 방향이 바뀌면 새로 판정한다', () => {
  const [before] = cardsOf(1).filter((c) => c.ticker === 'INTC');
  const again = { ...before, divergence: false, money: { ...before.money, volumePcr: 4.4 } };
  assert.equal(firstVerdict(again, [before]), true);
  assert.equal(firstVerdict({ ...before, divergence: true }, [{ ...before, divergence: false }]), false, '거짓도 유지 — 재생성마다 괴리가 쌓이지 않는다');
  assert.equal(firstVerdict({ ...again, publishedAt: 'q' }, [before]), false);
  assert.equal(firstVerdict({ ...again, money: { ...before.money, newOiSide: 'put' } }, [before]), false);
  for (const none of [undefined, null, []]) assert.equal(firstVerdict(before, none), true);
});
test('돈의 방향이 갈리면 괴리가 아니다 · 돈 자료가 없으면 건드리지 않는다', () => {
  assert.equal(moneyMoodOf({ oiPcr: 0.5, volumePcr: 2, newOiSide: 'put' }), 'neutral');
  assert.equal(moneyMoodOf({ oiPcr: 1.5, volumePcr: 0.5, newOiSide: 'put' }), 'cautious');
  assert.equal(moneyMoodOf({ oiPcr: 0, volumePcr: null, newOiSide: null }), 'bullish');
  assert.equal(moneyMoodOf({ oiPcr: 1, volumePcr: 1, newOiSide: null }), 'neutral');
  assert.equal(moneyMoodOf(null), 'neutral');
  const cards = [
    { ticker: 'A', hasMoneyData: true, money: { oiPcr: 0.5, newOiSide: 'put' as const }, moneyMood: 'bullish', divergence: true },
    { ticker: 'B', hasMoneyData: false, money: null, moneyMood: 'neutral', divergence: false },
  ];
  shareVerdicts(cards, []);
  assert.deepEqual(cards.map((c) => [c.moneyMood, c.divergence]), [['neutral', false], ['neutral', false]]);
});
test('정규장·장외 구분이 없다 — 판정 코드는 시각·세션을 읽지 않고 AI 를 부르지 않는다', () => {
  const src = fs.readFileSync('src/app/api/undercurrent/verdict.ts', 'utf8');
  assert.doesNotMatch(src, /Date\.|new Date|invokeJSON|fetch\(/);
  const route = fs.readFileSync('src/app/api/undercurrent/feed/route.ts', 'utf8');
  assert.equal(route.match(/invokeJSON\(/g)?.length, 1, 'AI 호출 지점 수 그대로');
});
