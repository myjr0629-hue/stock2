import { trackFunnel } from './funnelBeacon';
import { isFunnelSrc, type FunnelSrc, type GateLocale, type GateVariant } from './funnelSchema';
import { hardGateRuns, type HardGateRun } from './hardGateDelay';
import { shellPlatform } from './legalOneTap';

// ★12/11 안드 신규 관문 «8초 초과» 원인 계측 — 판정 단계별 소요를 회차당 1번 버킷으로 남긴다(동작 무변경).
// 판정 시도마다 기록표를 따로 두고(버린 시도의 늦은 완료는 무시), 판정 중에는 시각만 적는다.
// 비콘은 정산 1초 뒤 «진행 중 판정 0 · 화면 보임 · 같은 회차»일 때만 보내고, 정산 60초가 지나면 버린다
// — 어떤 판정의 8초 예산에도 계측 비용이 섞이지 않게(표본 일부 손실은 감수).
export type GatePhase = 'chunk' | 'rc' | 'offer' | 'elig';
type PhaseTiming = { start: number; elapsed: number | null };
export type GateAttempt = { run: HardGateRun; timings: Map<GatePhase, PhaseTiming> };
const currentAttempt = new WeakMap<HardGateRun, GateAttempt>();
const settledRuns = new WeakSet<HardGateRun>();
let judging = 0;
const SEND_WINDOW_MS = 60_000;
/** 판정 시작 — 새 기록표를 만든다. end() 로 판정 종료(정리 포함)를 알린다. */
export function beginGateJudgement(run: HardGateRun | null): { attempt: GateAttempt | null; end: () => void } {
  judging += 1;
  let ended = false;
  const end = () => { if (!ended) { ended = true; judging -= 1; } };
  if (!run || settledRuns.has(run)) return { attempt: null, end };
  const attempt: GateAttempt = { run, timings: new Map() };
  currentAttempt.set(run, attempt);
  return { attempt, end };
}
const live = (attempt: GateAttempt | null): attempt is GateAttempt =>
  !!attempt && currentAttempt.get(attempt.run) === attempt && !settledRuns.has(attempt.run) && attempt.run === hardGateRuns.current;
export function timeGatePhase<T>(attempt: GateAttempt | null, phase: GatePhase, work: Promise<T>): Promise<T> {
  if (!live(attempt) || attempt.timings.has(phase)) return work;
  const entry: PhaseTiming = { start: performance.now(), elapsed: null };
  attempt.timings.set(phase, entry);
  const done = () => { if (entry.elapsed === null) entry.elapsed = performance.now() - entry.start; };
  work.then(done, done);
  return work;
}
/** 회차 판정이 끝난 지점에서 1번 — 끝나지 않은 단계는 판정 시점까지 기다린 시간으로 기록한다. */
export function settleGatePhases(attempt: GateAttempt | null) {
  if (!live(attempt) || attempt.timings.size === 0) return;
  const { run, timings } = attempt;
  settledRuns.add(run);
  currentAttempt.delete(run);
  const settledAt = performance.now();
  const srcs = [...timings].map(([phase, { start, elapsed }]) => {
    const ms = elapsed ?? settledAt - start;
    const bucket = ms < 2000 ? 'lt2' : ms < 5000 ? '2to5' : ms < 8000 ? '5to8' : '8p';
    return `hg_ms_${phase}_${bucket}` as FunnelSrc;
  });
  const send = () => {
    if (run !== hardGateRuns.current || performance.now() - settledAt > SEND_WINDOW_MS) return;
    if (judging > 0 || document.visibilityState !== 'visible') { setTimeout(send, 1000); return; }
    for (const src of srcs) trackFunnel('fr_judge', { src });
  };
  setTimeout(send, 1000);
}

type Reason = Extract<FunnelSrc, `hg_nr_${string}`>;
export function gateReachBlocker(f: {
  existing: boolean; afterOnboarding: boolean; oneStock: boolean; passed: boolean;
  gateSwitch: boolean | null; legalDoc: boolean; checkingGrant: boolean; tierLoading: boolean;
}): Reason | null {
  if (f.existing && f.afterOnboarding) return 'hg_nr_existing';
  if (!f.afterOnboarding) return 'hg_nr_onb';
  if (f.oneStock) return 'hg_nr_stock';
  if (f.passed) return 'hg_nr_granted';
  if (f.gateSwitch !== true) return 'hg_nr_switch';
  if (f.legalDoc) return 'hg_nr_doc';
  if (f.checkingGrant) return 'hg_nr_adpass';
  return f.tierLoading ? 'hg_nr_tier' : null;
}

const pendingKey = 'signumhq.app.hardGate.pendingReason.v1';
type Decision = Extract<FunnelSrc, `hg_${string}`>;
// 이전 회차에서 이미 보인 동일 시트가 유지되면 ProPaywall은 open을 다시 보내지 않는다.
export const retainedGateRuns = new WeakSet<HardGateRun>();
const openedScheduledRuns = new WeakSet<HardGateRun>();
let pending: { run: HardGateRun; blocker: Reason | null; reason: Decision | null; stop: () => void } | null = null;

function saveReason(reason: Decision | null) {
  try {
    if (reason) window.localStorage.setItem(pendingKey, reason);
    else window.localStorage.removeItem(pendingKey);
  } catch { /* 저장소 차단 시 현재 실행의 메모리만 사용한다. */ }
}

// 새 회차 또는 콜드 스타트에서만 호출한다. 같은 실행의 짧은 복귀와 재마운트는 제외한다.
export function flushPreviousGateReach() {
  let reason: FunnelSrc | null = null;
  if (pending) {
    reason = pending.reason ?? pending.blocker ?? 'hg_nr_stale';
    pending.stop();
    pending = null;
    saveReason(null);
  } else {
    try {
      const saved = window.localStorage.getItem(pendingKey);
      if (!saved) return;
      window.localStorage.removeItem(pendingKey);
      if (isFunnelSrc(saved) && /^(hg_nr_|hg_off_|hg_ent_|hg_(noiap|status|nooffer|timeout|error)$)/.test(saved)) {
        reason = saved;
      }
    } catch { /* 저장소 차단 */ }
  }
  if (reason) trackFunnel('fr_judge', { src: reason });
}

export function reportGateDecision(run: HardGateRun | null, src: Decision) {
  if (run && openedScheduledRuns.has(run)) return;
  if (run && pending?.run === run) {
    pending.reason = src;
    saveReason(src);
  } else {
    trackFunnel('fr_judge', { src });
  }
}

export function reportGateOpen(run: HardGateRun, detail: { locale?: GateLocale; variant?: GateVariant }) {
  if (openedScheduledRuns.has(run)) return;
  openedScheduledRuns.add(run);
  if (pending?.run === run) {
    pending.stop();
    pending = null;
    saveReason(null);
  }
  trackFunnel('open', { src: 'hard_gate', ...detail });
}

export function reportGateUnopened(run: HardGateRun | null, reason: Reason) {
  if (!run || pending?.run !== run || pending.reason) return;
  pending.reason = reason;
  saveReason(reason);
}

// 관문 준비와 독립된 시계. 같은 회차의 언어 이동·재마운트는 원래 기한을 유지한다.
export function watchGateReach(run: HardGateRun) {
  if (openedScheduledRuns.has(run) || pending?.run === run) return;
  const remember = (fallback: Reason) => {
    if (pending?.run === run) reportGateUnopened(run, pending.blocker ?? (retainedGateRuns.has(run) ? 'hg_nr_held' : fallback));
  };
  const leaving = () => remember('hg_nr_hidden');
  const visibility = () => { if (document.visibilityState === 'hidden') leaving(); };
  // ★12/18 안드 신규 관문 판정 예산 16초 — 판정이 끝나기 전에 «기타»로 확정하지 않게 안드만 23초.
  const limit = shellPlatform() === 'android' ? 23_000 : 15_000;
  const timer = setTimeout(() => remember(document.visibilityState === 'hidden' ? 'hg_nr_hidden' : 'hg_nr_other'), limit);
  document.addEventListener('app:pause', leaving);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener?.('pagehide', leaving);
  pending = { run, reason: null, blocker: null, stop() {
    clearTimeout(timer);
    document.removeEventListener('app:pause', leaving);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener?.('pagehide', leaving);
  } };
  saveReason('hg_nr_stale');
}

export function noteGateBlocker(run: HardGateRun | null, reason: Reason | null) {
  if (!run || pending?.run !== run || pending.reason || pending.blocker === reason) return;
  pending.blocker = reason;
  saveReason(reason ?? 'hg_nr_stale');
}
