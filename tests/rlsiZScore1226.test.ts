// 멈춘 시장에서 리스크 점수가 저절로 오가지 않는다 — 이력과 같은 단계의 점수끼리 비교한다
import assert from 'node:assert/strict';
import { neutralRlsi, zScoreOf } from '../src/services/guardian/rlsiEngine';

const run = (dampened: number, history: number[], n: number, old = false) => {
  const out: number[] = [], sig: (string | null)[] = [];
  for (let i = 0; i < n; i++) {
    const z = zScoreOf(history, old ? dampened : neutralRlsi(dampened));
    const final = dampened + (50 + z.contrarianAdjustment * 5) * 0.05;
    history = [...history, Math.round(old ? final : neutralRlsi(dampened))].slice(-100);
    out.push(Number(final.toFixed(1))); sig.push(z.zSignal);
  }
  return { out, sig };
};
// 12/26 운영에서 본 상황: 보정 전 38.9, 이력에는 41·44 가 섞여 있다
const seed = Array.from({ length: 20 }, (_, i) => (i % 5 === 0 ? 44 : 41));
assert.ok(new Set(run(38.9, seed, 60, true).out).size > 1, '옛 방식은 같은 입력에서 점수가 오간다');
const now = run(38.9, seed, 60);
assert.deepEqual([...new Set(now.out)], [41.4]);
assert.ok(now.sig.every((s) => s === null));
// 진짜 급락은 그대로 잡는다
const calm = Array.from({ length: 20 }, (_, i) => 60 + (i % 4));
assert.equal(zScoreOf(calm, neutralRlsi(35)).zSignal, 'EXTREME_FEAR_REVERSAL');
assert.equal(zScoreOf(calm, neutralRlsi(80)).zSignal, 'EXTREME_OVERHEATED');
assert.equal(zScoreOf([50, 51], 20).zScore, null);
console.log('리스크 점수 보정 통과');
