import { hardGateDue, type HardGateRun } from './hardGateDelay';
import type { FunnelSrc } from './funnelSchema';
import { anyPaywallMounted } from './paywallPresence';
import { gateFlowActive } from './trialAnnounce';
import { isDay0Dashboard } from './day0';
import { reviewBusyAt } from './dailyPaywall';
import { reviewBlockReason, reviewRequestedAt } from '@/hooks/useReviewPrompt';

// ★12/20 신규 관문 «같은 세션 1회 재시도». 관문 회차(3회차 이상)에서
//   (cfg) 설정 읽기가 실패했고 24시간 저장값도 없어 관문이 조용히 안 뜬 경우, 또는
//   (to)  판정이 시간 초과로 끝난 경우
// 최소 25초 뒤 앞에 보이는 대시보드에서 한 번만 다시 판정한다. 1~2회차·횟수 모름은 절대 예약하지 않는다(대표 12/19 «2~3번까지는 광고만»).
// 저장값 수명(24시간)은 늘리지 않는다 — 비상 끄기가 오래된 on 으로 덮이면 안 된다.
export const GATE_RETRY_DELAY_MS = 25_000;
export const GATE_RETRY_MIN_RUN = 3;
export type GateRetryKind = 'cfg' | 'to';
export type GateRetryResult = 'open' | 'busy' | 'nocfg' | 'off' | 'fail' | 'gone';
export const GATE_RETRY_SRC = {
  cfg: 'hg_rt_cfg', to: 'hg_rt_to',
  open: 'hg_rt_open', busy: 'hg_rt_busy', nocfg: 'hg_rt_nocfg', off: 'hg_rt_off', fail: 'hg_rt_fail', gone: 'hg_rt_gone',
} as const satisfies Record<GateRetryKind | GateRetryResult, FunnelSrc>;

type RetryConfig = { on: boolean; delay: number; readFailed?: true };

/** 재시도 대상이면 종류, 아니면 null. 관문 회차가 «확실한» 3회차 이상만 — 72시간 경과만으로는 예약하지 않는다. */
export function gateRetryKind(f: {
  run: HardGateRun | null; platform: string; config: RetryConfig | null;
  /** 이번 회차 설정 GET 이 실패했고 저장값도 없었다 */
  unresolved: boolean;
  /** 이번 회차 판정이 시간 초과로 끝났다 */
  timedOut: boolean;
}): GateRetryKind | null {
  const { run, config } = f;
  if (!run || run.count === null || run.count < GATE_RETRY_MIN_RUN) return null;
  if (f.platform !== 'ios' && f.platform !== 'android') return null;
  if (!config) return null;
  if (config.readFailed) return f.unresolved && hardGateDue(run, config.delay) !== 'pass' ? 'cfg' : null;
  if (f.timedOut && config.on && hardGateDue(run, config.delay) !== 'pass') return 'to';
  return null;
}

/** 다른 시트·결제 화면·광고·평점 요청 등과 겹치는가(평점 요청·첫 실행 체험 페이월이 쓰는 검사를 그대로 쓴다). 'hidden' 은 앱이 뒤에 있다는 뜻. */
export function gateRetryBlocked(path: string): 'busy' | 'hidden' | null {
  if (anyPaywallMounted() || gateFlowActive()) return 'busy';
  const why = reviewBlockReason();
  if (why === 'hidden') return 'hidden';
  if (why) return 'busy';
  // 평점 요청이 막 예약·표시된 직후(하루 1회 페이월과 같은 조용한 시간)
  try { if (reviewBusyAt(reviewRequestedAt(), Date.now())) return 'busy'; } catch { return 'busy'; }
  return isDay0Dashboard(path) ? null : 'busy';
}

export type GateRetryEnv = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  visible(): boolean;
  /** 앱이 다시 앞으로 왔을 때 한 번 부른다. 해제 함수를 돌려준다. */
  whenVisible(fn: () => void): () => void;
  current(): HardGateRun | null;
  report(src: FunnelSrc): void;
};

/**
 * 실행(WebView)당 한 번만 예약한다. fire 는 재판정을 시작하면 true, 화면이 사라졌으면 false(= gone).
 * 결과는 settle 로 한 번만 기록한다. 판정이 시작된 뒤 watchdogMs 안에 결과가 없으면 fail 로 닫는다.
 */
export function createGateRetry() {
  let used = false;
  let state: { run: HardGateRun; kind: GateRetryKind; phase: 'wait' | 'judging' | 'done'; env: GateRetryEnv; stops: Array<() => void> } | null = null;
  const stopAll = () => { state?.stops.splice(0).forEach(stop => stop()); };
  const api = {
    get used() { return used; },
    kind(run: HardGateRun | null): GateRetryKind | null { return state && state.run === run ? state.kind : null; },
    judging(run: HardGateRun | null): boolean { return !!state && state.run === run && state.phase === 'judging'; },
    schedule(run: HardGateRun, kind: GateRetryKind, fire: () => boolean, env: GateRetryEnv, delayMs = GATE_RETRY_DELAY_MS): boolean {
      if (used) return false;
      used = true;
      const current = { run, kind, phase: 'wait' as const, env, stops: [] as Array<() => void> };
      state = current;
      env.report(GATE_RETRY_SRC[kind]);
      const go = () => {
        if (state !== current || current.phase !== 'wait') return;
        stopAll();
        if (env.current() !== run) { api.settle(run, 'gone'); return; }
        if (!env.visible()) { current.stops.push(env.whenVisible(go)); return; }
        if (!fire()) api.settle(run, 'gone');
      };
      const timer = env.setTimeout(go, delayMs);
      current.stops.push(() => env.clearTimeout(timer));
      return true;
    },
    /** 재판정 시작(관문 효과가 이 회차를 재시도로 다룬다). */
    begin(run: HardGateRun, watchdogMs: number): boolean {
      if (!state || state.run !== run || state.phase !== 'wait') return false;
      const current = state;
      stopAll();
      current.phase = 'judging';
      const timer = current.env.setTimeout(() => { if (state === current) api.settle(run, 'fail'); }, watchdogMs);
      current.stops.push(() => current.env.clearTimeout(timer));
      return true;
    },
    settle(run: HardGateRun | null, result: GateRetryResult): boolean {
      if (!state || state.run !== run || state.phase === 'done') return false;
      stopAll();
      state.phase = 'done';
      state.env.report(GATE_RETRY_SRC[result]);
      return true;
    },
  };
  return api;
}

// 타이머와 화면 이동은 독립적이다. 이동 시작부터 경로가 커밋될 때까지도 대시보드를 떠난 상태다.
export function createRetryDashboard() {
  let dashboard = false;
  let paused = false;
  let waitForReturn = false;
  let wake: (() => void) | undefined;
  const ready = () => dashboard && !waitForReturn && !paused && document.visibilityState === 'visible'
    && isDay0Dashboard(window.location?.pathname ?? null);
  const check = () => { if (wake && ready()) wake(); };
  const pause = () => { paused = true; };
  const resume = () => { paused = false; check(); };
  return {
    ready,
    requireReturn() { waitForReturn = true; },
    visit(path: string | null) {
      const next = isDay0Dashboard(path);
      if (next && !dashboard) waitForReturn = false;
      dashboard = next;
      check();
    },
    whenReady(fn: () => void) {
      wake = fn;
      return () => { wake = undefined; };
    },
    listen(onLeave: () => void) {
      const leave = () => { dashboard = false; onLeave(); };
      document.addEventListener('app:dashboard-leave', leave);
      document.addEventListener('app:pause', pause);
      document.addEventListener('app:resume', resume);
      document.addEventListener('visibilitychange', check);
      return () => {
        document.removeEventListener('app:dashboard-leave', leave);
        document.removeEventListener('app:pause', pause);
        document.removeEventListener('app:resume', resume);
        document.removeEventListener('visibilitychange', check);
      };
    },
  };
}
