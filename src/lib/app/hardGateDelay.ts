import type { MiniStore } from './trialAnnounce';

export const HARD_GATE_MARKED_AT_KEY = 'signumhq.app.hardGate.markedAt.v1';
export const HARD_GATE_RUNS_KEY = 'signumhq.app.hardGate.runs.v1';
export const HARD_GATE_RELOAD_AT_KEY = 'signumhq.app.hardGate.reloadAt.v1';
const RESUME_MS = 30 * 60_000;
const MAX_GRACE_MS = 72 * 60 * 60_000;

function consumeShellReload(now: number): boolean {
  try {
    const session = window.sessionStorage;
    const raw = session.getItem(HARD_GATE_RELOAD_AT_KEY);
    if (raw === null) return false;
    session.removeItem(HARD_GATE_RELOAD_AT_KEY);
    const at = Number(raw);
    return Number.isSafeInteger(at) && at > 0 && at <= now && now - at <= 60_000;
  } catch { return false; }
}

export function hardGateDelay(value: unknown): number {
  const n = typeof value === 'string' && /^[1-5]$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5 ? n : 3;
}

export type HardGateRun = { count: number | null; at: number; markedAt: number };

// 인스턴스 하나가 WebView 콜드 스타트 하나다. React 재마운트와 두 종류의 복귀 알림을 합친다.
export function createHardGateRuns() {
  let current: HardGateRun | null = null;
  let backgroundAt: number | null = null;
  return {
    get current() { return current; },
    leave(now = Date.now()) { backgroundAt ??= now; },
    enter(store: MiniStore | null, resume: boolean, now = Date.now()): HardGateRun {
      const longResume = resume && backgroundAt !== null && now - backgroundAt > RESUME_MS;
      if (resume) backgroundAt = null;
      if (current && !longResume) return current;
      const reloaded = !current && consumeShellReload(now);
      let markedAt = current?.markedAt ?? now;
      let count: number | null = null;
      if (store) {
        try {
          const stamp = store.getItem(HARD_GATE_MARKED_AT_KEY);
          if (stamp === null) store.setItem(HARD_GATE_MARKED_AT_KEY, String(markedAt));
          else if (Number.isSafeInteger(Number(stamp)) && Number(stamp) > 0) markedAt = Number(stamp);
          else store.setItem(HARD_GATE_MARKED_AT_KEY, String(markedAt));
        } catch { /* 횟수 기록이 실패해도 표식 시각은 따로 보존한다. */ }
        try {
          const raw = store.getItem(HARD_GATE_RUNS_KEY);
          const previous = raw === null ? 0 : Number(raw);
          const valid = raw !== null && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(previous);
          if (reloaded && valid) count = previous;
          else if (raw === null || valid) {
            const next = String(Math.min(previous + 1, Number.MAX_SAFE_INTEGER));
            store.setItem(HARD_GATE_RUNS_KEY, next);
            if (store.getItem(HARD_GATE_RUNS_KEY) === next) count = Number(next);
          }
        } catch { /* 횟수를 확인하지 못했으면 72시간 안전망만 쓴다. */ }
      }
      current = { count, at: now, markedAt };
      return current;
    },
  };
}

export function hardGateDue(run: HardGateRun, delay: number) {
  if (delay === 1 || (run.count !== null && run.count >= delay)) return 'runs';
  return run.at - run.markedAt >= MAX_GRACE_MS ? 'age' : 'pass';
}

export function hardGateRunSrc(count: number | null) {
  if (count === null) return 'hg_run_unknown';
  if (count === 1) return 'hg_run1';
  if (count === 2) return 'hg_run2';
  return count === 3 ? 'hg_run3' : 'hg_run4p';
}

export const hardGateRuns = createHardGateRuns();
export const openedHardGateRuns = new WeakSet<HardGateRun>();
