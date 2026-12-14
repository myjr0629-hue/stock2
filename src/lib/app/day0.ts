import type { HardGateRun } from './hardGateDelay';
import { fetchResponseWithDeadline } from './requestDeadline';
import { PAYWALL_OPEN_KEY, type MiniStore } from './trialAnnounce';

export const DAY0_KEY = 'signumhq.app.day0.v1';
export const DAY0_DELAY = 45_000;
export type Day0Reason = 'd0_off' | 'd0_pro' | 'd0_seen' | 'd0_sheet' | 'd0_bg' | 'd0_nocard' | 'd0_trial';

export function day0Target(run: HardGateRun | null, platform: string): run is HardGateRun {
  return run?.count === 1 && (platform === 'ios' || platform === 'android');
}

// 회차는 언어 전환·짧은 복귀에는 유지되고 콜드 스타트·긴 복귀에는 교체된다.
export type Day0Attempt = {
  run: HardGateRun;
  enabled: Promise<boolean>;
  completed?: boolean;
  ended?: boolean;
  reported: Set<Day0Reason>;
};
const attempts = new WeakMap<HardGateRun, Day0Attempt>();
export function day0Attempt(run: HardGateRun): Day0Attempt {
  let attempt = attempts.get(run);
  if (!attempt) {
    const enabled = fetchResponseWithDeadline('/api/app/day0', 2000, { cache: 'no-store' })
      .then(async r => r.ok && (await r.json())?.on === true).catch(() => false);
    attempt = { run, enabled, reported: new Set() };
    attempts.set(run, attempt);
  }
  return attempt;
}

export function isDay0Dashboard(path: string | null) {
  return /\/app-view\/dash\/?$/.test(path ?? '');
}

export function day0Time(path: string, ticker: string | null, elapsed: number, detailTicker?: string) {
  if (!isDay0Dashboard(path)) return null;
  if (ticker) return ticker === detailTicker ? 0 : null;
  return Math.max(0, DAY0_DELAY - elapsed);
}

export function day0Blocker(s: {
  pro: boolean; pending: boolean; adPass: boolean; otherPaywall: boolean;
  foreground: boolean; sheet: boolean; store: MiniStore | null; run: HardGateRun;
}): Day0Reason | 'unavailable' | null {
  if (s.pro || s.pending || s.adPass) return 'd0_pro';
  try {
    if (!s.store) return 'unavailable';
    if (s.otherPaywall || s.store.getItem(DAY0_KEY) !== null ||
        Number(s.store.getItem(PAYWALL_OPEN_KEY)) >= s.run.at) return 'd0_seen';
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
