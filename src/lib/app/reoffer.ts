import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import type { PlanOffer } from '@/services/revenueCat';
import { dailyDay, dailyShownToday, markDailyShown } from './dailyPaywall';
import { DAY0_KEY } from './day0';
import { HARD_GATE_MARKED_AT_KEY } from './hardGateDelay';
import { hasTrialOffer } from './firstRunPaywall';
import { fetchResponseWithDeadline } from './requestDeadline';
import { FIRST_RUN_SHOWN_KEY, GATE_DAY_KEY, otherSheetToday, PAYWALL_OPEN_KEY, trialAnnouncedToday, type MiniStore } from './trialAnnounce';

export const REOFFER_KEY = 'signumhq.app.reoffer.v1';
export const REOFFER_INTERVAL = 7 * 86400_000;

export const REOFFER_CHECK_KEY = 'signumhq.app.reoffer.checkedAt.v1';
export const CHECK_INTERVAL = 86400_000;

function elapsed(last: string | null, now: number, interval: number) {
  return last === null || (Number.isSafeInteger(Number(last)) && Number(last) > 0 && now - Number(last) >= interval);
}

export function checkDue(store: MiniStore, now = Date.now()) {
  try { return elapsed(store.getItem(REOFFER_CHECK_KEY), now, CHECK_INTERVAL); }
  catch { return false; }
}

// SDK 호출 전에 기록한다. 시간 초과·중단·자격 미확인도 같은 한도를 적용한다.
let checking = false;
export async function checkReofferOnce<T>(store: MiniStore, prepare: () => Promise<T>) {
  if (checking || !checkDue(store)) return null;
  checking = true;
  const stamp = String(Date.now());
  try {
    store.setItem(REOFFER_CHECK_KEY, stamp);
    if (store.getItem(REOFFER_CHECK_KEY) !== stamp) return null;
    return await prepare();
  } finally {
    checking = false;
  }
}

export async function reofferEnabled() {
  try {
    const response = await fetchResponseWithDeadline('/api/app/reoffer', 2000, { cache: 'no-store' });
    return response.ok && (await response.json())?.on === true;
  } catch { return false; }
}

// 과거 권한·코드 이력은 보지 않는다. 현재 구독이나 공유 권한이 있거나 SDK 응답이 불완전하면 제외.
export function freeForReoffer(info: CustomerInfo | null | undefined) {
  const active = info?.entitlements?.active;
  return !!active && typeof active === 'object' && !Array.isArray(active) && Object.keys(active).length === 0 &&
    Array.isArray(info?.activeSubscriptions) && info.activeSubscriptions.length === 0;
}

export function canReoffer(s: {
  platform: string; confirmedFree: boolean; pro: boolean; pending: boolean;
  sync: 'idle' | 'pending' | 'failed'; otherPaywall: boolean; busy: boolean;
  store: MiniStore | null; launchedAt: number;
}, now = Date.now()) {
  if ((s.platform !== 'ios' && s.platform !== 'android') || !s.confirmedFree || s.pro || s.pending ||
      s.sync !== 'idle' || s.otherPaywall || s.busy || !s.store) return false;
  try {
    const store = s.store;
    if (!(Number(store.getItem(PAYWALL_OPEN_KEY)) < s.launchedAt) || otherSheetToday(store, now) ||
        dailyShownToday(store, now) || trialAnnouncedToday(store, now)) return false;
    // day0의 '1'은 최초 관문 표식과 같은 현지 날짜에만 발급된다. 날짜를 모르면 양보한다.
    const day0 = store.getItem(DAY0_KEY);
    const day0At = day0 === '1' ? store.getItem(HARD_GATE_MARKED_AT_KEY) : day0;
    if (day0 !== null && !day0At) return false;
    for (const at of [day0At, store.getItem(FIRST_RUN_SHOWN_KEY)]) {
      if (at !== null && (!Number.isSafeInteger(Number(at)) || Number(at) <= 0 ||
          Number(at) > now || dailyDay(Number(at)) === dailyDay(now))) return false;
    }
    return elapsed(store.getItem(REOFFER_KEY), now, REOFFER_INTERVAL);
  } catch { return false; }
}

export function claimReoffer(s: Parameters<typeof canReoffer>[0], offers: readonly PlanOffer[], now = Date.now()) {
  if (!hasTrialOffer(offers.filter(o => o.trialDays === 7)) || !canReoffer(s, now) || !s.store) return false;
  try {
    // ValueWall의 gate_first·ad_nofill과 daily_open이 모두 읽을 수 있어야 연다.
    const today = dailyDay(now);
    s.store.setItem(GATE_DAY_KEY, today);
    if (s.store.getItem(GATE_DAY_KEY) !== today || !markDailyShown(s.store, now)) return false;
    s.store.setItem(REOFFER_KEY, String(now));
    return s.store.getItem(REOFFER_KEY) === String(now);
  } catch { return false; }
}
