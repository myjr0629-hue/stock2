import type { ExpiredOffer, PlanOffer } from '@/services/revenueCat';
import { trialDaysFor, type TrialProductLike } from './proPlans';
import { fetchResponseWithDeadline } from './requestDeadline';

export async function readPlayRetrySwitch() {
  try {
    const res = await fetchResponseWithDeadline('/api/app/play-retry', 2000, { cache: 'no-store' });
    return res.ok && (await res.json())?.on === true;
  } catch { return false; }
}

export function playAnnualTrial(offers: PlanOffer[]) {
  return offers.find(p => p.plan === 'annual' && p.trialDays === 7 && p.priceString?.trim() &&
    p.pricePerMonthString?.trim() && p.pkg?.product?.identifier && trialDaysFor(p.pkg.product as TrialProductLike, 'android') === 7);
}

// 다시 조회한 SDK 객체는 참조가 달라진다. 표시 가격이 같아도 다른 패키지·옵션이면 거절한다.
export function playDiscountId(offer?: ExpiredOffer | null) {
  if (offer?.platform !== 'android') return null;
  const { pkg, option } = offer;
  const fields = [pkg?.presentedOfferingContext?.offeringIdentifier ?? pkg?.offeringIdentifier,
    pkg?.identifier, pkg?.product?.identifier, option?.storeProductId, option?.productId, option?.id,
    pkg?.product?.currencyCode, offer.priceString, offer.regularPriceString];
  if (option?.isBasePlan !== false || fields.some(value => typeof value !== 'string' || !value.trim())) return null;
  return JSON.stringify([offer.kind, ...fields]);
}

// 관문 재마운트와 다른 진입점에서도 같은 실행 회차는 한 번만 묻는다.
export const askedPlayRuns = new WeakSet<object>();

// 취소 콜백보다 늦게 오는 복귀와 관리 화면에서 돌아오는 복귀만 허용한다.
// app:resume · visibilitychange가 함께 울려도 다음 일반 복귀까지 시트를 남기지 않는다.
const returns = new WeakMap<PlanOffer[], { managing: boolean; until: number }>();
export function expectPlayReturn(offers: PlanOffer[], managing = false) {
  returns.set(offers, { managing, until: Date.now() + (managing ? 30 * 60_000 : 1500) });
}
export function keepPlayRetryOnReturn(offers: PlanOffer[]) {
  const pending = returns.get(offers);
  if (!pending || Date.now() >= pending.until) return false;
  if (pending.managing) expectPlayReturn(offers);
  return true;
}
export function clearPlayReturn(offers: PlanOffer[]) { returns.delete(offers); }
