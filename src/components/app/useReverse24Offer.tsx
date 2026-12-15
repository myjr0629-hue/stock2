'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { hasTrialOffer } from '@/lib/app/firstRunPaywall';
import { foregroundSyncState } from '@/lib/app/foregroundProSync';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { getProSnapshot, subscribePro } from '@/lib/app/proEntitlement';
import { keepPlayRetryOnReturn } from '@/lib/app/playRetry';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { redeemReturnActive } from '@/lib/app/redeem';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { reverse24, type ReverseMoment } from '@/lib/app/reverse24';
import { isAppInForeground } from '@/lib/native/appActivity';
import { fullScreenAds } from '@/services/fullScreenAdSession';
import { isStoreFlowActive, subscribeStoreFlow, type PlanOffer } from '@/services/revenueCat';
import type { ProPaywall } from './ProPaywall';

type Sheet = { Paywall: typeof ProPaywall; moment: ReverseMoment; offers: PlanOffer[]; annualOn: boolean };

// 12/16 관문 3차: 약관을 읽고 돌아와도 같은 시트·같은 선택을 유지하도록 마운트를 지키고 표시만 숨긴다(기존 관문과 같은 방식).
export function ReverseSheet({ sheet, locale, close, visible = true }: { sheet: Sheet; locale: string; close(): void; visible?: boolean }) {
  useBannerSuppression(visible);
  return <sheet.Paywall src="reverse24" reverseMoment={sheet.moment} locale={locale} trialHead gateVisible={visible}
    annualTrialDefault={sheet.annualOn} offers={sheet.offers} onClose={close} />;
}

const buying = () => proPurchaseState.getSnapshot() || isStoreFlowActive();
const entitled = () => storeProSignal.active() || getProSnapshot().isPro;
const blocked = () => !isAppInForeground() || shellPlatform() === 'web' || coveringSheet() ||
  redeemReturnActive() || fullScreenAds.isBusy() || !!document.querySelector('[aria-modal="true"]');

const idle = () => false;
const noSubscription = () => () => {};
function subscribeBuying(update: () => void) {
  const clean = [proPurchaseState.subscribe(update), subscribeStoreFlow(update)];
  return () => clean.forEach(fn => fn());
}

type OfferWindow = ReturnType<typeof reverse24.offerWindow>;
const refreshes = new WeakMap<OfferWindow, Promise<Sheet | null>>();
function prepare(window: OfferWindow) {
  const { moment, until } = window;
  const flight = refreshes.get(window);
  if (flight) return flight;
  const started = performance.now();
  const result = withinDeadline(async () => {
    const [{ prepareHardGate }, { ProPaywall: Paywall }] = await Promise.all([import('./HardGatePaywall'), import('./ProPaywall')]);
    if (reverse24.pending() !== moment || buying() || Date.now() >= until) return null;
    const plans = await prepareHardGate(started, true);
    return plans.decision === 'gate' && hasTrialOffer(plans.offers)
      ? { Paywall, moment, offers: plans.offers, annualOn: plans.annualOn } : null;
  }, Math.min(HARD_GATE_WAIT_MS, Math.max(0, until - Date.now()))).catch(() => null);
  refreshes.set(window, result);
  return result;
}

export function useReverse24Offer(phase: ReturnType<typeof reverse24.phase>, onboarded: boolean, ready: boolean, locale: string) {
  const active = phase === 'active';
  const reverse = active || phase === 'expired' || phase === 'done';
  const busy = useSyncExternalStore(reverse ? subscribeBuying : noSubscription, reverse ? buying : idle, idle);
  const moment = useSyncExternalStore(reverse24.subscribe, reverse24.pending, () => null);
  const { loading, confirmedFree, tier } = useTier();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const webPro = tier === 'pro' || tier === 'elite';

  // SDK 초기화 실패도 ready가 되므로 스토어의 실제 무료 응답까지 확인한다.
  useEffect(() => {
    if (!active || !onboarded || busy || loading || webPro || !confirmedFree) return;
    const start = () => {
      const pro = getProSnapshot();
      if (pro.ready && !pro.isPro && storeProSignal.latest() === false && !buying() && reverse24.claimStart()) {
        trackFunnel('reverse24_start', { src: 'app' });
      }
    };
    const clean = [subscribePro(start), storeProSignal.subscribe(start)];
    start();
    return () => clean.forEach(fn => fn());
  }, [active, onboarded, busy, loading, webPro, confirmedFree]);

  useEffect(() => {
    if (!sheet) return;
    const close = () => { if (!buying() && isAppInForeground() && !keepPlayRetryOnReturn(sheet.offers)) setSheet(null); };
    const check = () => { if (entitled()) setSheet(null); };
    if (webPro || !reverse || (phase === 'expired' && !busy)) setSheet(null);
    check();
    const unsubscribe = storeProSignal.subscribe(check);
    document.addEventListener('app:resume', close);
    document.addEventListener('visibilitychange', close);
    return () => {
      unsubscribe();
      document.removeEventListener('app:resume', close);
      document.removeEventListener('visibilitychange', close);
    };
  }, [sheet, webPro, reverse, phase, busy]);

  useEffect(() => {
    if (!moment) return;
    const attempt = reverse24.offerWindow(moment);
    const expiry = moment === 'expiry';
    // 결제·복원으로 중단된 만료는 안정 화면에서 기존 관문으로 넘긴다.
    if (expiry && buying()) { attempt.interrupted = true; return; }
    if (!ready || sheet) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let paused = false;
    const pause = () => { paused = true; };
    const current = () => live && reverse24.pending() === moment;
    const passed = () => adPassGranted(adPassDay());
    const unstable = () => blocked() || foregroundSyncState() === 'pending';
    const skip = () => {
      if (!current()) return;
      if (expiry && buying()) { attempt.interrupted = true; return; }
      // 12/16 관문 3차: 동기화 지연에 묶여 관문이 무기한 미뤄지지 않게 — 판정은 기존 관문 흐름에 넘긴다.
      reverse24.consume(moment);
    };
    if (expiry) {
      const remaining = attempt.until - Date.now();
      if (attempt.interrupted || remaining <= 0 || passed()) { skip(); return; }
      deadline = setTimeout(skip, remaining);
    }
    const check = async () => {
      if (!current()) return;
      if (buying() || webPro || entitled() || passed() || Date.now() >= attempt.until) return skip();
      if (unstable()) { timer = setTimeout(check, 400); return; }
      if (loading || !confirmedFree || foregroundSyncState() === 'failed') return skip();
      paused = false;
      const offer = await prepare(attempt);
      if (!current()) return;
      if (buying() || entitled() || passed() || Date.now() >= attempt.until) return skip();
      if (paused || unstable()) { timer = setTimeout(check, 400); return; }
      if (reverse24.consume(moment) && offer && foregroundSyncState() !== 'failed') setSheet(offer);
    };
    document.addEventListener('app:pause', pause);
    document.addEventListener('visibilitychange', pause);
    timer = setTimeout(check, loading ? 2000 : 400);
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(deadline);
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('visibilitychange', pause);
    };
  }, [moment, busy, ready, loading, confirmedFree, webPro, sheet]);

  const reverseSheet = sheet && !webPro && reverse
    ? <ReverseSheet locale={locale} sheet={sheet} close={() => setSheet(null)} /> : null;
  return { reverseSheet, waitingForStore: phase === 'done' && busy };
}
