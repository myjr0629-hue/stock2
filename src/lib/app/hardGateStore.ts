import { PRO_ENTITLEMENT_ID } from '@/config/iap';
import { hardGateDecisionWithReason } from '@/lib/app/hardGate';
import { timeGatePhase, type GateAttempt } from '@/lib/app/hardGateReach';
import { readAnnualTrialSwitch } from '@/lib/app/annualTrialDefault';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { confirmExpiredStorePro, getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { initRevenueCat, getProOffers, isStoreFlowActive, isProFromCustomerInfo } from '@/services/revenueCat';

const sharedProNow = () => storeProSignal.active() || getProSnapshot().isPro;
const purchasePending = () => proPurchaseState.getSnapshot() || isStoreFlowActive();

export async function currentPro(refresh = false) {
  const { Purchases } = await import('@revenuecat/purchases-capacitor');
  const askedAt = Date.now();
  if (refresh) await Purchases.invalidateCustomerInfoCache();
  const { customerInfo } = await Purchases.getCustomerInfo();
  const active = customerInfo?.entitlements?.active;
  if (!active || typeof active !== 'object' || Array.isArray(active)) return null;
  const pro = isProFromCustomerInfo(customerInfo);
  if (refresh && !pro) {
    const expires = customerInfo.entitlements.all?.[PRO_ENTITLEMENT_ID]?.expirationDate;
    // SDK가 오프라인 캐시를 돌려줘도 그 응답보다 최신인 공유 PRO를 해제하지 않는다.
    const observedAt = Math.min(askedAt, Date.parse(customerInfo.requestDate));
    if (expires && Date.parse(expires) <= observedAt) confirmExpiredStorePro(observedAt);
  }
  return pro;
}

// 화면 코드와 독립적으로 읽는다. 결제 진행 여부와 공유 권한은 표시 판정 직전에 다시 확인한다.
async function readStore(refresh: boolean, timing: GateAttempt | null, waitForFree: boolean) {
  const platform = shellPlatform();
  // ★12/11 timing(신규 관문 안드 회차)이면 단계별 소요만 잰다 — 값·순서·기다림은 그대로.
  const t = platform === 'android' ? timing : null;
  const iapAvailable = platform !== 'web' && await timeGatePhase(t, 'rc', initRevenueCat());
  // ★12/22 다시 읽는 판정(refresh)은 PRO 확인과 가격·체험 자격을 함께 시작한다 — PRO 면 받은 가격은 버린다.
  const early = refresh && !waitForFree && iapAvailable && !sharedProNow() && !purchasePending()
    ? [getProOffers().catch(() => []), readAnnualTrialSwitch()] as const : null;
  const freshPro = refresh && iapAvailable && !purchasePending() ? await currentPro(true).catch(() => null) : null;
  const eligible = iapAvailable && !sharedProNow() && !purchasePending() && (!refresh || freshPro === false);
  const [pro, plans, annualOn] = eligible ? await Promise.all([
    refresh ? freshPro : timeGatePhase(t, 'elig', currentPro()).catch(() => null), early?.[0] ?? timeGatePhase(t, 'offer', getProOffers()).catch(() => []), early?.[1] ?? readAnnualTrialSwitch(),
  ]) : [freshPro, [], false] as const;
  const offers = plans.filter(p => p.priceString.trim() && p.pkg?.product?.identifier);
  return { platform, iapAvailable, pro, offers, annualOn };
}

function decide(store: Awaited<ReturnType<typeof readStore>>, started: number, budget?: number) {
  const { platform, iapAvailable, pro, offers, annualOn } = store;
  const pending = purchasePending();
  const verdict = hardGateDecisionWithReason({
    marked: true, on: true, platform, iapAvailable, pro, offers: offers.length,
    sharedPro: sharedProNow(), pending,
    elapsed: performance.now() - started, budget,
  });
  return { ...verdict, offers, annualOn, pending } as const;
}

export async function prepareHardGate(started: number, refresh = false, timing: GateAttempt | null = null, budget?: number, waitForFree = false) {
  return decide(await readStore(refresh, timing, waitForFree), started, budget);
}

export async function prepareScheduledGate<M>(sheet: Promise<M>, started: number, timing: GateAttempt | null, budget: number, refresh = false) {
  const [module, store] = await Promise.all([sheet, readStore(refresh, timing, false)]);
  return { module, verdict: decide(store, started, budget) };
}
