import { etDay } from '@/lib/app/funnelSchema';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { gateOfferEligible } from '@/lib/app/expiredOffer';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { fetchResponseWithDeadline, withinDeadline } from '@/lib/app/requestDeadline';
import { isAppInForeground } from '@/lib/native/appActivity';
import { loadIndiaPrepaid } from './indiaPrepaid';
import { isStoreFlowActive, loadExpiredOffer } from './revenueCat';
import { readTrialRenewalOff } from './trialRenewalOff';

const impressions = 'signumhq.app.gateExitOffer.days';

const today = () => etDay(new Date(Date.now()));

function availableDays() {
  const raw = window.localStorage.getItem(impressions);
  const days: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(days) || days.length >= 3 || !days.every(day => typeof day === 'string') || days.includes(today())) return null;
  return days;
}

export function claimGateExitOffer(): boolean {
  try {
    const days = availableDays();
    if (!days) return false;
    const next = JSON.stringify([...days, today()]);
    window.localStorage.setItem(impressions, next);
    return window.localStorage.getItem(impressions) === next;
  } catch { return false; }
}

// ★12/10 iOS 추가 — 끝난 무료 코드·체험 이력자만(애플 프로모션 오퍼 expired_50_1m, 기존 만료 할인과 같은 서명·결제 경로)
const gatePlatform = () => { const p = shellPlatform(); return p === 'android' || p === 'ios' ? p : null; };

function canPresent(stillEligible: () => boolean) {
  return gatePlatform() !== null && stillEligible() && isAppInForeground() && !isStoreFlowActive() && !proPurchaseState.getSnapshot();
}

// 표시와 탭 모두 현재 고객과 Play 옵션을 확인한다. 노출 횟수와 원격 스위치는 진입 때만 읽는다.
export async function readGateExitOffer(stillEligible: () => boolean) {
  if (!canPresent(stillEligible)) return null;
  return withinDeadline(async () => {
    const platform = gatePlatform();
    if (!platform) return null;
    const [customer, prepaid] = await Promise.all([readTrialRenewalOff(true), platform === 'android' ? loadIndiaPrepaid() : Promise.resolve('ios')]);
    if (typeof prepaid !== 'string' || prepaid === 'error' || customer?.platform !== platform ||
        !gateOfferEligible(customer.customerInfo, platform) || !canPresent(stillEligible)) return null;
    const offer = await loadExpiredOffer();
    return offer?.platform === platform && canPresent(stillEligible) ? offer : null;
  }, 2500);
}

export async function prepareGateExitOffer(stillEligible: () => boolean) {
  try {
    if (!canPresent(stillEligible) || !availableDays()) return null;
    const response = await fetchResponseWithDeadline('/api/app/exit-offer', 1500, { cache: 'no-store' });
    if (!response.ok || (await response.json()).on !== true) return null;
    return await readGateExitOffer(stillEligible);
  } catch { return null; }
}
