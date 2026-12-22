'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { PRO_ENTITLEMENT_ID } from '@/config/iap';
import { hardGateDecisionWithReason } from '@/lib/app/hardGate';
import { timeGatePhase, type GateAttempt } from '@/lib/app/hardGateReach';
import { readAnnualTrialSwitch } from '@/lib/app/annualTrialDefault';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { wlUI } from '@/lib/app/watchlistUI';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { confirmExpiredStorePro, getProSnapshot, useWatchlistPro } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { initRevenueCat, getProOffers, isStoreFlowActive, isProFromCustomerInfo, type PlanOffer } from '@/services/revenueCat';
import type { GateValue } from '@/lib/app/gateValue';
import type { AdPassOffer, HardGateSource } from '@/lib/app/hardGateAdPass';
import { useHardGateReward } from './useHardGateReward';
import type { AskAction, AskMoment, OneStockSession } from '@/lib/app/oneStock';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { useTier } from '@/contexts/TierContext';
import { useGateExitOffer } from './useGateExitOffer';
import { ProPaywall } from './ProPaywall';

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

// 호출부가 모듈 적재부터 8초를 잰다. SDK 초기화는 IAP_LIVE·네이티브·스토어 연결 구성까지 검사한다.
export async function prepareHardGate(started: number, refresh = false, timing: GateAttempt | null = null, budget?: number) {
  const platform = shellPlatform();
  // ★12/11 timing(신규 관문 안드 회차)이면 단계별 소요만 잰다 — 값·순서·기다림은 그대로.
  const t = platform === 'android' ? timing : null;
  const iapAvailable = platform !== 'web' && await timeGatePhase(t, 'rc', initRevenueCat());
  // ★12/22 다시 읽는 판정(refresh)은 PRO 확인과 가격·체험 자격을 함께 시작한다 — PRO 면 받은 가격은 버린다.
  const early = refresh && iapAvailable && !sharedProNow() && !purchasePending()
    ? [getProOffers().catch(() => []), readAnnualTrialSwitch()] as const : null;
  const freshPro = refresh && iapAvailable && !purchasePending() ? await currentPro(true).catch(() => null) : null;
  const eligible = iapAvailable && !sharedProNow() && !purchasePending() && (!refresh || freshPro === false);
  const [pro, plans, annualOn] = eligible ? await Promise.all([
    refresh ? freshPro : timeGatePhase(t, 'elig', currentPro()).catch(() => null), early?.[0] ?? timeGatePhase(t, 'offer', getProOffers()).catch(() => []), early?.[1] ?? readAnnualTrialSwitch(),
  ]) : [freshPro, [], false] as const;
  const offers = plans.filter(p => p.priceString.trim() && p.pkg?.product?.identifier);
  const pending = purchasePending();
  const verdict = hardGateDecisionWithReason({
    marked: true, on: true, platform, iapAvailable, pro, offers: offers.length,
    sharedPro: sharedProNow(), pending,
    elapsed: performance.now() - started, budget,
  });
  return { ...verdict, offers, annualOn, pending } as const;
}

export function HardGatePaywall({ onGateShown, s1, locale, offers, annualOn, onDone, gateValue, oneStockTicker, ask, askSession, adPassOffer = null, visible = true, src = 'hard_gate' }: {
  onGateShown?: () => void;
  s1?: { onShown(): void; onFree(): void };
  ask?: AskMoment; askSession?: OneStockSession; locale: string; offers: PlanOffer[]; annualOn: boolean; gateValue?: GateValue | null; onDone: () => void; adPassOffer?: AdPassOffer | null; visible?: boolean; src?: HardGateSource; oneStockTicker?: string | null;
}) {
  const shared = useSyncExternalStore(storeProSignal.subscribe, storeProSignal.active, () => false);
  const { isPro } = useWatchlistPro();
  const adPass = useHardGateReward(adPassOffer, !s1 && visible && !shared && !isPro, src, locale);
  const { confirmedFree, loading } = useTier();
  const gateExit = useGateExitOffer(!s1 && visible && !shared && !isPro && !adPass?.busy && !loading && confirmedFree);
  useBannerSuppression(true);
  useEffect(() => { if (shared || isPro) onDone(); }, [shared, isPro, onDone]);
  if (shared || isPro) return null;
  // 첫 제안의 닫기는 할인·광고 시트를 거치지 않고 무료 종목으로 돌아간다.
  if (s1) return <ProPaywall hardGate src="hard_gate" gateValue={gateValue} trialHead offers={offers} annualTrialDefault={annualOn}
    locale={locale} gateVisible={visible} onS1Shown={s1.onShown} dismissAsk={s1.onFree} onClose={onDone} />;
  const sheet = wlUI.getSnapshot().sheet;
  const pendingBell = sheet?.oneStockPending && sheet.kind === 'alertUpsell';
  function recordAsk(action: AskAction) {
    const src = ask && askSession?.claimAskEvent(ask, action);
    if (src) trackFunnel('onestock_why', { src });
  }
  return <ProPaywall onGateShown={onGateShown} gateExit={shellPlatform() === 'android' || shellPlatform() === 'ios' ? gateExit : undefined} dashboardAsk={ask === 'c'} onAskAction={ask ? recordAsk : undefined} dismissAsk={ask === 'a' || ask === 'c' ? askSession?.dismissAsk : undefined} {...(pendingBell && { onProConfirmed: onDone })} hardGate gateValue={gateValue} oneStockTicker={oneStockTicker} gateVisible={visible} adPass={adPass} locale={locale} src={src} trialHead annualTrialDefault={annualOn} offers={offers} onClose={onDone} />;
}
