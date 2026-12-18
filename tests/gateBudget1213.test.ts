import test from 'node:test';
import assert from 'node:assert/strict';
import { gateJudgeRemaining, HARD_GATE_WAIT_MS, HARD_GATE_WAIT_ANDROID_MS, newGateBudget, hardGateDecision } from '@/lib/app/hardGate';

test('판정 시작 후 재진입은 남은 시간만 사용한다', () => {
  assert.equal(gateJudgeRemaining(0), HARD_GATE_WAIT_MS);
  assert.equal(gateJudgeRemaining(5000), 3000);
  assert.equal(gateJudgeRemaining(7999), 1);
  assert.equal(gateJudgeRemaining(8000), 0);
  assert.equal(gateJudgeRemaining(9000), 0);
  assert.equal(gateJudgeRemaining(-1), HARD_GATE_WAIT_MS);
  assert.equal(gateJudgeRemaining(NaN), HARD_GATE_WAIT_MS);
});

test('안드 판정과 타이머는 같은 8초 경계를 쓴다', () => {
  const base = { marked: true, on: true, platform: 'android', iapAvailable: true, pro: false, sharedPro: false, pending: false, offers: 1 };
  for (const elapsed of [0, 6000, 7999, 8000, 9000]) {
    assert.equal(hardGateDecision({ ...base, elapsed }), gateJudgeRemaining(elapsed) ? 'gate' : 'hg_timeout');
  }
});

test('★12/18 안드 신규 관문은 16초 예산 — 판정과 타이머가 같은 경계', () => {
  const budget = newGateBudget('android');
  assert.equal(budget, HARD_GATE_WAIT_ANDROID_MS);
  assert.equal(budget, 16000);
  const base = { marked: true, on: true, platform: 'android', iapAvailable: true, pro: false, sharedPro: false, pending: false, offers: 1, budget };
  for (const elapsed of [0, 7999, 8000, 12000, 15999, 16000, 17000]) {
    assert.equal(hardGateDecision({ ...base, elapsed }), gateJudgeRemaining(elapsed, budget) ? 'gate' : 'hg_timeout');
  }
  assert.equal(hardGateDecision({ ...base, elapsed: 10000 }), 'gate');
});

test('★12/18 iOS·웹과 예산 미지정 호출은 8초 그대로', () => {
  assert.equal(newGateBudget('ios'), HARD_GATE_WAIT_MS);
  assert.equal(newGateBudget('web'), HARD_GATE_WAIT_MS);
  const base = { marked: true, on: true, platform: 'android', iapAvailable: true, pro: false, sharedPro: false, pending: false, offers: 1 };
  assert.equal(hardGateDecision({ ...base, elapsed: 10000 }), 'hg_timeout');
  assert.equal(hardGateDecision({ ...base, platform: 'ios', elapsed: 8000, budget: newGateBudget('ios') }), 'hg_timeout');
});
