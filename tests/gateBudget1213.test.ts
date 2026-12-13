import test from 'node:test';
import assert from 'node:assert/strict';
import { otherDialogOpen, gateJudgeRemaining, HARD_GATE_WAIT_MS, ANDROID_GATE_MIN_JUDGE_MS, ANDROID_GATE_MAX_TOTAL_MS, hardGateDecision } from '@/lib/app/hardGate';
import { readFileSync } from 'node:fs';

test('iOS·웹은 예전 그대로 8초 - 경과', () => {
  assert.equal(gateJudgeRemaining('ios', 0), HARD_GATE_WAIT_MS);
  assert.equal(gateJudgeRemaining('ios', 5000), 3000);
  assert.equal(gateJudgeRemaining('ios', 9000), 0);
  assert.equal(gateJudgeRemaining('web', 7000), 1000);
});

test('안드: 스위치가 늦게 와도 판정 최소 6초 · 총 15초 상한', () => {
  assert.equal(gateJudgeRemaining('android', 0), HARD_GATE_WAIT_MS, '바로 오면 8초');
  assert.equal(gateJudgeRemaining('android', 1000), 7000);
  assert.equal(gateJudgeRemaining('android', 5000), ANDROID_GATE_MIN_JUDGE_MS, '설정 5초 소비 → 그래도 6초');
  assert.equal(gateJudgeRemaining('android', 9000), ANDROID_GATE_MIN_JUDGE_MS, '9초 경과 → 6초(총 15초)');
  assert.equal(gateJudgeRemaining('android', 12000), 3000, '총 15초 상한');
  assert.equal(gateJudgeRemaining('android', 15000), 0);
  assert.equal(gateJudgeRemaining('android', 20000), 0);
  assert.equal(gateJudgeRemaining('android', NaN), HARD_GATE_WAIT_MS);
});

test('판정 elapsed 는 budgetStart 기준 — 남은 예산 안이면 hg_timeout 아님', () => {
  const remaining = gateJudgeRemaining('android', 5000);   // 6000
  const budgetStart = 0 - (HARD_GATE_WAIT_MS - remaining);  // now=0 기준
  const base = { marked: true, on: true, platform: 'android', iapAvailable: true, pro: false, sharedPro: false, pending: false, offers: 1 };
  assert.equal(hardGateDecision({ ...base, elapsed: 5900 - budgetStart }), 'gate', '판정 5.9초 → 열림');
  assert.equal(hardGateDecision({ ...base, elapsed: 6000 - budgetStart }), 'hg_timeout', '6초 다 쓰면 시간 초과');
});

test('관문 화면은 판정 예산 함수와 budgetStart 를 쓴다', () => {
  const src = readFileSync('src/components/app/AppFirstRunOnboarding.tsx', 'utf8');
  assert.match(src, /const remaining = gateJudgeRemaining\(shellPlatform\(\), judgeNow - started\);/);
  assert.match(src, /const budgetStart = judgeNow - \(HARD_GATE_WAIT_MS - remaining\);/);
  assert.match(src, /prepareHardGate\(budgetStart, false, gateAttempt\)/);
});

test('다른 시트 판별 — 관문 자신·숨김 제외, 다른 aria-modal 은 열림', () => {
  const make = (nodes: Array<{ modal: boolean; inGate?: boolean; hidden?: boolean }>) => ({
    querySelectorAll: () => nodes.filter(n => n.modal).map(n => ({ closest: (sel: string) => (sel === '[data-hard-gate]' && n.inGate) || (sel === '[hidden]' && n.hidden) ? {} : null })),
  }) as unknown as Document;
  assert.equal(otherDialogOpen(make([])), false);
  assert.equal(otherDialogOpen(make([{ modal: true, inGate: true }])), false, '관문 대기 화면은 제외');
  assert.equal(otherDialogOpen(make([{ modal: true, hidden: true }])), false, '숨김은 제외');
  assert.equal(otherDialogOpen(make([{ modal: true }])), true, '대시보드 구독 시트 등');
});

test('관문 화면: 같은 시각 기준·다른 시트 열려 있으면 기다렸다 열기·정리 때 대기 취소', () => {
  const src = readFileSync('src/components/app/AppFirstRunOnboarding.tsx', 'utf8');
  assert.match(src, /const judgeNow = performance\.now\(\);/);
  assert.match(src, /if \(!otherDialogOpen\(document\)\) \{ open\(\); return; \}/);
  assert.match(src, /stopWait\?\.\(\); \};/);
});
