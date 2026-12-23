import test from 'node:test';
import assert from 'node:assert/strict';
import { orphanNumberReasons } from '../src/lib/ai/claimChecks';

test('괄호 속 티커 바로 뒤 등락률은 주어가 있는 숫자다', () => {
  for (const s of [
    '섹터 자금은 AI 전력망(-8.5%)·반도체(SMH, -4.4%)에서 빠져 사이버보안(HACK, +6.3%)으로 옮겨 갔습니다.',
    'Money left Semiconductors (SMH, -4.4%) for Healthcare (XLV, +2.6%).',
    '資金は半導体（SMH、-4.4%）からヘルスケア（XLV, +2.6%）へ移りました。',
  ]) assert.deepEqual(orphanNumberReasons(s), [], s);
});

test('주어 없는 숫자와 느슨한 괄호는 예전처럼 탈락한다', () => {
  assert.ok(orphanNumberReasons('이는 강한 흐름이며, -4.4%로 이어졌습니다.').length);
  assert.ok(orphanNumberReasons('흐름이 이어졌고(전반적으로, -4.4%) 확인됩니다.').length);
  assert.ok(orphanNumberReasons('It eased (overall, -4.4%) again.').length);
});
