import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import { PRO_ENTITLEMENT_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';
import { expiredOfferEligible, hasOnlyTrialPurchases } from '@/lib/app/expiredOffer';
import { resolveCodeuserWeek } from './codeuserWeek';
import { codeuserWeekNotice, trialExpiredNotice } from '@/lib/app/trialExpired';
import { priceOfferOn, priceOfferState, rememberPriceTrial, type PriceOfferSrc } from '@/lib/app/priceOffer';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { trackFunnel } from '@/lib/app/funnel';
import { loadExpiredOffer, type ExpiredOffer, type PurchaseOutcome } from './revenueCat';
import { readTrialRenewalOff } from './trialRenewalOff';

export type PreparedPriceOffer = { key: string; offer: ExpiredOffer };

type PriceTrial = { key: string; period: string; canBuy: boolean; phase: 'active' | 'expired' | 'renewing' };

function priceTrial(info: CustomerInfo, platform: string, now: number): PriceTrial | null {
  const pro = info.entitlements?.all?.[PRO_ENTITLEMENT_ID];
  if (!pro || pro.isSandbox !== false || pro.ownershipType !== 'PURCHASED' || (pro.billingIssueDetectedAt && (pro.isActive || platform !== 'ios')) ||
      pro.periodType !== 'TRIAL' || !hasOnlyTrialPurchases(info, pro)) return null;
  if (!(platform === 'ios' && pro.store === 'APP_STORE' || platform === 'android' && pro.store === 'PLAY_STORE')) return null;
  const start = Date.parse(pro.latestPurchaseDate);
  const end = Date.parse(pro.expirationDate ?? '');
  if (!(start <= now && end > start)) return null;
  const period = `${start}:${end}`;
  const [product, idPlan] = pro.productIdentifier.split(':');
  const key = [platform, product, start, end].join('|');
  if (!pro.isActive) {
    return expiredOfferEligible(info) && trialExpiredNotice(info, platform, now, null) ? { key, period, phase: 'expired', canBuy: true } : null;
  }
  const active = info.entitlements.active?.[PRO_ENTITLEMENT_ID];
  if (!active?.isActive || active.productIdentifier !== pro.productIdentifier || active.willRenew !== pro.willRenew ||
      typeof pro.willRenew !== 'boolean' || end <= now || !Array.isArray(info.activeSubscriptions) ||
      info.activeSubscriptions.length !== 1 || info.activeSubscriptions[0].split(':')[0] !== pro.productIdentifier.split(':')[0]) return null;
  // Play 동일 상품·기본 요금제 winback은 기본 교체 모드를 사용한다. 연간→월간은 별도 교체 인자가 필요하다.
  const samePlayPlan = product === PRO_MONTHLY_PRODUCT_ID && (pro.productPlanIdentifier ?? idPlan) === 'monthly';
  return { key, period, phase: pro.willRenew ? 'renewing' : 'active', canBuy: !pro.willRenew && (platform === 'ios' || samePlayPlan) };
}

// ★12/21 30일 iOS 해지 사유 «가격» 13 → 첫 달 할인 노출 0. 못 보인 단계를 하나 남긴다(price_offer_skip · 출처 po_*).
export type PriceSkip = 'po_off' | 'po_error' | 'po_nosnap' | 'po_notrial' | 'po_period' | 'po_cantbuy' | 'po_state' | 'po_nooffer';
const skipPrice = (src: PriceSkip) => { trackFunnel('price_offer_skip', { src }); return null; };

export async function preparePriceAnswer(expectedPeriod?: string): Promise<PreparedPriceOffer | null> {
  const on = await priceOfferOn();
  if (!on) return skipPrice(on === false ? 'po_off' : 'po_error');
  const snapshot = await readTrialRenewalOff(true).catch(() => null);
  if (!snapshot) return skipPrice('po_nosnap');
  const trial = priceTrial(snapshot.customerInfo, snapshot.platform, Date.now());
  if (!trial) return skipPrice('po_notrial');
  if (trial.phase === 'expired' || (expectedPeriod && trial.period !== expectedPeriod)) return skipPrice('po_period');
  rememberPriceTrial(trial.key);
  if (!trial.canBuy) return skipPrice('po_cantbuy');
  if (priceOfferState() !== 'pending|' + trial.key) return skipPrice('po_state');
  const offer = await withinDeadline(loadExpiredOffer, 2500).catch(() => null);
  return offer && offer.platform === snapshot.platform ? { key: trial.key, offer } : skipPrice('po_nooffer');
}

/** 탭 시점의 고객·스위치·표시 가격을 재검증한다. 결제는 같은 할인 옵션으로만 시작한다. */
export async function buyPriceOffer(
  prepared: { offer: ExpiredOffer; key?: string }, src: PriceOfferSrc,
  purchase: (offer: ExpiredOffer, src: PriceOfferSrc) => Promise<PurchaseOutcome>,
  stillOpen: () => boolean,
): Promise<PurchaseOutcome> {
  trackFunnel('price_offer_tap', { src });
  let result: PurchaseOutcome = { ok: false, isPro: false, error: 'offer_unavailable' };
  try {
    let offer: ExpiredOffer | null = null;
    if (src === 'codeuser_week') {
      const snap = await readTrialRenewalOff(true);
      const notice = snap && codeuserWeekNotice(snap.customerInfo, snap.platform, Date.now(), null);
      if (snap && notice && notice.period === prepared.key) offer = await resolveCodeuserWeek(snap.platform);
    } else if (src === 'gate_exit_offer') {
      const { readGateExitOffer } = await import('./gateExitOffer');
      offer = await readGateExitOffer(stillOpen);
    } else if (await priceOfferOn()) {
      const snap = await readTrialRenewalOff(true);
      const trial = snap && priceTrial(snap.customerInfo, snap.platform, Date.now());
      if (trial?.canBuy && trial.key === prepared.key && trial.phase === (src === 'trial_off' ? 'active' : 'expired')) {
        offer = await withinDeadline(loadExpiredOffer, 2500);
      }
    }
    if (offer && offer.platform === prepared.offer.platform && offer.pkg.product.currencyCode === prepared.offer.pkg.product.currencyCode &&
        offer.priceString === prepared.offer.priceString && offer.regularPriceString === prepared.offer.regularPriceString &&
        stillOpen() && document.visibilityState === 'visible') {
      if (proPurchaseState.getSnapshot()) return { ok: false, isPro: false, busy: true };
      result = await purchase(offer, src);
    }
  } catch { /* 할인 실패. 정가 구매로 이어가지 않는다. */ }
  if (result.busy) return result;
  trackFunnel(result.ok ? 'price_offer_success' : result.cancelled ? 'price_offer_cancel' : 'price_offer_error', { src });
  return result;
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof readTrialRenewalOff>>>;
/** 복귀 시 처음 읽은 기간과 캐시를 비운 뒤의 기간·상태가 모두 일치해야 한다. */
export async function returningPriceOffer(snapshot: Snapshot) {
  const state = priceOfferState();
  if (!state) return null;
  const initial = priceTrial(snapshot.customerInfo, snapshot.platform, Date.now());
  if (!initial || initial.phase === 'renewing' || (state !== 'pending|' + initial.key && state !== 'shown|' + initial.key)) return null;
  if (!await priceOfferOn()) return null;
  if (state === 'shown|' + initial.key) return { trial: initial, offer: null };
  if (!initial.canBuy) return null;
  const fresh = await readTrialRenewalOff(true);
  const trial = fresh && priceTrial(fresh.customerInfo, fresh.platform, Date.now());
  if (!trial?.canBuy || trial.key !== initial.key || trial.phase !== initial.phase) return null;
  const offer = await withinDeadline(loadExpiredOffer, 2500).catch(() => null);
  return { trial, offer: offer?.platform === snapshot.platform && priceOfferState() === state ? offer : null };
}
