import { dailyDay, dailyShownToday } from './dailyPaywall';
import type { Day0Route } from './funnelSchema';
import type { HardGateRun } from './hardGateDelay';
import { fetchResponseWithDeadline } from './requestDeadline';
import { PAYWALL_OPEN_KEY, type MiniStore } from './trialAnnounce';

export const DAY0_KEY = 'signumhq.app.day0.v1';
const DAY0_ELIGIBLE_KEY = 'signumhq.app.day0.eligible.v1';
export const DAY0_DELAY = 45_000;
export const DAY0_DETAIL_DELAY = 18_000;
export type Day0Reason = 'd0_off' | 'd0_pro' | 'd0_seen' | 'd0_sheet' | 'd0_bg' | 'd0_nocard' | 'd0_trial';

export function day0Target(run: HardGateRun | null, platform: string): run is HardGateRun {
  return run?.count === 1 && (platform === 'ios' || platform === 'android');
}

// 첫날 무료 세션 자격만 이어받는다. 다음 회차에 무료 종목을 다시 발급하지 않는다.
export function rememberDay0(run: HardGateRun, store: MiniStore | null) {
  try { store?.setItem(DAY0_ELIGIBLE_KEY, String(run.markedAt)); } catch { /* 이번 회차만 사용 */ }
}

export function day0ResumeTarget(run: HardGateRun, store: MiniStore | null, now = Date.now()) {
  try {
    return (run.count ?? 0) > 1 && dailyDay(now) === dailyDay(run.markedAt) &&
      store?.getItem(DAY0_ELIGIBLE_KEY) === String(run.markedAt) && store.getItem(DAY0_KEY) === null &&
      Number(store.getItem(PAYWALL_OPEN_KEY)) < run.markedAt;
  } catch { return false; }
}

// 회차는 언어 전환·짧은 복귀에는 유지되고 콜드 스타트·긴 복귀에는 교체된다.
export type Day0Attempt = {
  run: HardGateRun;
  enabled: Promise<boolean>;
  completed?: boolean;
  paused?: boolean;
  resumes: number;
  ended?: true | 'until_resume';
  reported: Set<Day0Reason>;
};
const attempts = new WeakMap<HardGateRun, Day0Attempt>();
export function day0Attempt(run: HardGateRun): Day0Attempt {
  let attempt = attempts.get(run);
  if (!attempt) {
    const enabled = fetchResponseWithDeadline('/api/app/day0', 2000, { cache: 'no-store' })
      .then(async r => r.ok && (await r.json())?.on === true).catch(() => false);
    const returning = run.count !== 1;
    attempt = { run, enabled, completed: returning, resumes: returning ? 1 : 0, reported: new Set() };
    attempts.set(run, attempt);
  }
  return attempt;
}

// 권한 요청 중의 일시 정지와 네이티브·문서의 중복 복귀 신호는 제외한다.
export function day0Activity(run: HardGateRun, foreground: boolean) {
  const attempt = attempts.get(run);
  if (!attempt?.completed) return false;
  if (!foreground) { attempt.paused = true; return false; }
  if (!attempt.paused) return false;
  attempt.paused = false;
  if (attempt.ended === 'until_resume') attempt.ended = undefined;
  attempt.resumes++;
  return true;
}

export function isDay0Dashboard(path: string | null) {
  return /\/app-view\/dash\/?$/.test(path ?? '');
}

export function day0Timing(path: string, ticker: string | null, elapsed: number,
  progress: { detailTicker?: string; detailAt?: number }, resumed: boolean, now = performance.now()
): { route: Day0Route; delay: number } | null {
  if (!path.includes('/app-view/') || /\/app-view\/(terms|privacy|onboarding)(\/|$)/.test(path)) return null;
  if (resumed) return { route: 'resume', delay: 0 };
  const dashboard = isDay0Dashboard(path);
  if (!ticker) return dashboard ? { route: 'no_stock_timer', delay: Math.max(0, DAY0_DELAY - elapsed) } : null;
  if (ticker !== progress.detailTicker || progress.detailAt === undefined) return null;
  if (/\/app-view\/cmd\/?$/.test(path)) {
    return { route: 'detail_timer', delay: Math.max(0, DAY0_DETAIL_DELAY - (now - progress.detailAt)) };
  }
  return { route: dashboard ? 'dashboard' : 'detail_leave', delay: 0 };
}

export function day0Blocker(s: {
  pro: boolean; pending: boolean; adPass: boolean; otherPaywall: boolean;
  foreground: boolean; sheet: boolean; store: MiniStore | null; run: HardGateRun;
}): Day0Reason | 'unavailable' | null {
  if (s.pro || s.pending || s.adPass) return 'd0_pro';
  try {
    if (!s.store || dailyDay(Date.now()) !== dailyDay(s.run.markedAt)) return 'unavailable';
    if (s.otherPaywall || s.store.getItem(DAY0_KEY) !== null || dailyShownToday(s.store) ||
        Number(s.store.getItem(PAYWALL_OPEN_KEY)) >= s.run.markedAt) return 'd0_seen';
  } catch { return 'unavailable'; }
  if (!s.foreground) return 'd0_bg';
  return s.sheet ? 'd0_sheet' : null;
}

export function claimDay0(store: MiniStore | null) {
  try {
    if (!store || store.getItem(DAY0_KEY) !== null) return false;
    store.setItem(DAY0_KEY, '1');
    return store.getItem(DAY0_KEY) === '1';
  } catch { return false; }
}
