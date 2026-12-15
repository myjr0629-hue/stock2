'use client';

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { reviewBlockReason, reviewRequestedAt } from '@/hooks/useReviewPrompt';
import { dailyRouteOk, reviewBusyAt } from '@/lib/app/dailyPaywall';
import { readAnnualTrialSwitch } from '@/lib/app/annualTrialDefault';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { foregroundSyncState } from '@/lib/app/foregroundProSync';
import { paymentSeenThisLaunch } from '@/lib/app/funnelBeacon';
import { gatePaywallSlot, storeProSignal } from '@/lib/app/gatePaywall';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { hardGateRuns, openedHardGateRuns } from '@/lib/app/hardGateDelay';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { getProSnapshot, useWatchlistPro } from '@/lib/app/proEntitlement';
import { keepPlayRetryOnReturn } from '@/lib/app/playRetry';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { redeemReturnActive } from '@/lib/app/redeem';
import { canReoffer, checkDue, checkReofferOnce, claimReoffer, freeForReoffer, reofferEnabled } from '@/lib/app/reoffer';
import { reofferBlocked, subscribeReofferPriority } from '@/lib/app/reofferPriority';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { isAppInForeground } from '@/lib/native/appActivity';
import { getProOffers, initRevenueCat, isStoreFlowActive } from '@/services/revenueCat';

const STABLE_MS = 4500;
const purchasing = () => proPurchaseState.getSnapshot() || isStoreFlowActive();

async function prepare(ready: () => boolean) {
  if (!await initRevenueCat() || !ready()) return null;
  const { Purchases } = await import('@revenuecat/purchases-capacitor');
  if (!ready()) return null;
  await Purchases.invalidateCustomerInfoCache();
  if (!ready()) return null;
  const { customerInfo } = await Purchases.getCustomerInfo();
  if (!freeForReoffer(customerInfo) || !ready()) return null;
  // getProOffers는 매번 iOS 소개 오퍼 자격 또는 Play 기본 옵션의 freePhase를 확인한다.
  const [plans, annualOn, { ProPaywall: Paywall }] = await Promise.all([
    getProOffers(), readAnnualTrialSwitch(), import('./ProPaywall'),
  ]);
  const offers = plans.filter(o => o.priceString.trim() && o.pkg?.product?.identifier);
  return { offers, annualOn, Paywall };
}
type Sheet = NonNullable<Awaited<ReturnType<typeof prepare>>>;

export function ReofferPaywall({ locale, pathname }: { locale: string; pathname: string }) {
  const { loading, tier, confirmedFree } = useTier();
  const shared = useSyncExternalStore(storeProSignal.subscribe, storeProSignal.active, () => false);
  const { isPro } = useWatchlistPro();
  const entitled = isPro || shared || tier === 'pro' || tier === 'elite';
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const blocked = useSyncExternalStore(subscribeReofferPriority, reofferBlocked, () => true);
  useBannerSuppression(!!sheet && !blocked);

  useLayoutEffect(() => {
    if (entitled || blocked) { setSheet(null); return; }
    if (sheet) {
      const close = () => {
        if (document.visibilityState !== 'hidden' && !keepPlayRetryOnReturn(sheet.offers) && !purchasing()) setSheet(null);
      };
      document.addEventListener('app:resume', close);
      document.addEventListener('visibilitychange', close);
      return () => {
        document.removeEventListener('app:resume', close);
        document.removeEventListener('visibilitychange', close);
      };
    }
    if (loading || !confirmedFree || !dailyRouteOk(pathname) || shellPlatform() === 'web') return;
    let store: Storage;
    try { store = window.localStorage; } catch { return; }
    const launchedAt = performance.timeOrigin || Date.now() - performance.now();
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const state = () => {
      const run = hardGateRuns.current;
      return {
        platform: shellPlatform(), store, launchedAt, confirmedFree,
        pro: entitled || getProSnapshot().isPro || storeProSignal.active(),
        pending: purchasing(), sync: foregroundSyncState(),
        otherPaywall: paymentSeenThisLaunch() || (!!run && openedHardGateRuns.has(run)),
        busy: reofferBlocked() || !isAppInForeground() || coveringSheet() || gatePaywallSlot.busy() || redeemReturnActive() ||
          reviewBusyAt(reviewRequestedAt(), Date.now()) || !!reviewBlockReason() || adPassGranted(adPassDay()) ||
          !!document.querySelector('[data-hard-gate]'),
      };
    };
    const check = async (turn: number, until: number) => {
      if (turn !== generation || !checkDue(store)) return;
      // Android 복귀 동기화가 늦으면 완료를 기다린다. 실패·시간 초과는 다음 복귀로 넘긴다.
      if (foregroundSyncState() === 'pending' && performance.now() < until) {
        timer = setTimeout(() => void check(turn, until), 400);
        return;
      }
      const ready = () => turn === generation && canReoffer(state());
      if (!ready()) return;
      try {
        if (!await reofferEnabled() || !ready()) return;
        // 시간 상한이 지나도 진행 중인 SDK 호출이 끝나야 다음 조회가 가능하다.
        const result = await withinDeadline(() => checkReofferOnce(store, () => prepare(ready)),
          HARD_GATE_WAIT_MS, () => { if (turn === generation) generation++; });
        if (result && turn === generation && claimReoffer(state(), result.offers)) setSheet(result);
      } catch { /* 저장·조회 실패 시 표시하지 않는다. */ }
    };
    const cancel = () => { generation++; clearTimeout(timer); };
    const schedule = () => {
      cancel();
      if (!isAppInForeground()) return;
      const turn = generation;
      const until = performance.now() + STABLE_MS + HARD_GATE_WAIT_MS;
      timer = setTimeout(() => void check(turn, until), STABLE_MS);
    };
    schedule();
    document.addEventListener('app:pause', schedule);
    document.addEventListener('app:resume', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      cancel();
      document.removeEventListener('app:pause', schedule);
      document.removeEventListener('app:resume', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [pathname, locale, loading, confirmedFree, entitled, blocked, sheet]);

  return sheet && !entitled && !blocked ? <sheet.Paywall locale={locale} src="reoffer" trialHead annualTrialDefault={sheet.annualOn}
    offers={sheet.offers} onClose={() => setSheet(null)} /> : null;
}
