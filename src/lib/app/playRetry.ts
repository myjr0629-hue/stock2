import type { ExpiredOffer, PlanOffer } from '@/services/revenueCat';
import { isMorePlayRetrySource, type FunnelSrc } from './funnelSchema';
import { trialDaysFor, type TrialProductLike } from './proPlans';
import { fetchResponseWithDeadline } from './requestDeadline';

export async function readPlayRetrySwitch(src?: FunnelSrc) {
  try {
    const res = await fetchResponseWithDeadline('/api/app/play-retry', 2000, { cache: 'no-store' });
    const field = src === 'hard_gate_all' ? 'existing' : src && isMorePlayRetrySource(src) ? 'more' : 'on';
    return res.ok && (await res.json())?.[field] === true;
  } catch { return false; }
}

// 기존 관문과 관문 밖에서 보여 준 상품·옵션·갱신가를 재조회한 상품과 비교한다.
export function playWeekId(offer?: PlanOffer | null) {
  if (!offer || offer.plan === 'lifetime' || offer.trialDays !== 7 || !offer.priceString?.trim()) return null;
  const { pkg } = offer;
  const product = pkg?.product;
  if (!product?.identifier || trialDaysFor(product as TrialProductLike, 'android') !== 7) return null;
  const option = product.defaultOption;
  const renewal = option?.fullPricePhase?.price;
  return JSON.stringify([offer.plan, pkg.presentedOfferingContext?.offeringIdentifier ?? pkg.offeringIdentifier,
    pkg.identifier, product.identifier, option?.id, option?.productId, option?.storeProductId,
    offer.priceString, offer.pricePerMonthString, offer.price, offer.currencyCode,
    product.priceString, product.price, product.currencyCode, renewal?.amountMicros, renewal?.currencyCode]);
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

// 기존 설치는 관문이 내려간 동안에도 같은 WebView에서 복귀한다.
// 문서당 한 번만 복귀를 관찰하고, 컴포넌트 콜백은 언마운트와 함께 해제한다.
type Resume = (expired: boolean) => void;
const resumeListeners = new WeakMap<Document, Set<Resume>>();
export function observePlayResume(doc: Document, listener: Resume) {
  const listeners = resumeListeners.get(doc) ?? new Set<Resume>();
  if (!resumeListeners.has(doc)) {
    resumeListeners.set(doc, listeners);
    let paused: number | null = null;
    const leave = () => { paused ??= Date.now(); };
    const resume = () => {
      if (doc.visibilityState === 'hidden') return;
      const expired = paused !== null && Date.now() - paused >= 30 * 60_000;
      paused = null;
      if (expired) askedPlayRuns.delete(doc);
      listeners.forEach(fn => fn(expired));
    };
    doc.addEventListener('app:pause', leave);
    doc.addEventListener('app:resume', resume);
    doc.addEventListener('visibilitychange', () => doc.visibilityState === 'hidden' ? leave() : resume());
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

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
