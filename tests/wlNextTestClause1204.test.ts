/** 12/4 운영 시험 생성(B 판) — «다음 시험대» 역할 절 이음말 확장. 실행: ts-node(--transpile-only) tests/wlNextTestClause1204.test.ts */
import assert from 'node:assert/strict';
import { currentPositionClause } from '../src/lib/ai/watchlistDepth';
const cases: Array<[string, string]> = [
  ['SKHY 정규장, Gamma Flip $127 위라 딜러 헤지가 변동을 누르기 쉬운 구간이고 다음 시험대는 Call Wall $145', 'SKHY 정규장, Gamma Flip $127 위라 딜러 헤지가 변동을 누르기 쉬운 구간'],
  ['SKHY regular session: above Gamma Flip $127, so dealer hedging can dampen swings; the next test is Call Wall $145', 'SKHY regular session: above Gamma Flip $127, so dealer hedging can dampen swings'],
  ['SKHY 通常取引、Gamma Flip $127の上で次の節目はCall Wall $145の局面', 'SKHY 通常取引、Gamma Flip $127の上'],
  ['ANT regular session: above Gamma Flip $115, dealer hedging can dampen swings with Call Wall $125 as the next test', 'ANT regular session: above Gamma Flip $115, dealer hedging can dampen swings'],
  ['SOXL 정규장, Gamma Flip $44 위인데, 다음 시험대는 Call Wall $50 자리', 'SOXL 정규장, Gamma Flip $44 위인데'],
  ['NVDA after-hours: above Gamma Flip $150 in positive gamma, so dealer hedging can dampen swings, with Call Wall $160 the next test', 'NVDA after-hours: above Gamma Flip $150 in positive gamma, so dealer hedging can dampen swings'],
];
for (const [t, want] of cases) assert.equal(currentPositionClause(t), want, t);
// 역할 절에 방향·돌파 같은 주장이 붙으면 원문 전체 검사
for (const t of ['X 정규장, Call Wall $50 아래, 다음 시험대는 Call Wall $50 돌파', 'X regular session: below Call Wall $50; the next test is Call Wall $50 breakout', 'X 정규장 다음 시험대는 Call Wall $50']) assert.equal(currentPositionClause(t), t, t);
// B 판 중복 검사: 숫자까지 같을 때만 중복, A 판은 옛 규칙(숫자 무시)
import { dedupeInsights } from '../src/services/watchlistAiLineService';
{
  const seen: Record<string, string> = {};
  dedupeInsights('SOXL', { ko: 'SOXL 정규장, Gamma Flip $44 위라 딜러 헤지가 변동을 누르는 구간' }, seen, true);
  assert.equal(dedupeInsights('SKHY', { ko: 'SKHY 정규장, Gamma Flip $127 위라 딜러 헤지가 변동을 누르는 구간' }, seen, true).reasons.length, 0);
  assert.equal(dedupeInsights('ABC', { ko: 'ABC 정규장, Gamma Flip $44 위라 딜러 헤지가 변동을 누르는 구간' }, seen, true).reasons.length, 1);
  const seenA: Record<string, string> = {};
  dedupeInsights('SOXL', { ko: 'SOXL 정규장, Gamma Flip $44 위라 딜러 헤지가 변동을 누르는 구간' }, seenA);
  assert.equal(dedupeInsights('SKHY', { ko: 'SKHY 정규장, Gamma Flip $127 위라 딜러 헤지가 변동을 누르는 구간' }, seenA).reasons.length, 1);
}
console.log('wlNextTestClause1204 ok');
