'use client';

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { claimDay0, day0Blocker, day0Timing, isDay0Dashboard, type Day0Attempt, type Day0Reason } from '@/lib/app/day0';
import type { Day0Route } from '@/lib/app/funnelSchema';
import { hasTrialOffer } from '@/lib/app/firstRunPaywall';
import { foregroundSyncState } from '@/lib/app/foregroundProSync';
import { paymentSeenThisLaunch, trackFunnel } from '@/lib/app/funnelBeacon';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { readGateValue, type GateValue } from '@/lib/app/gateValue';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { hardGateRuns, openedHardGateRuns } from '@/lib/app/hardGateDelay';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { currentOneStock, oneStockProgress, type OneStockSession } from '@/lib/app/oneStock';
import { getProSnapshot, useWatchlistPro } from '@/lib/app/proEntitlement';
import { keepPlayRetryOnReturn } from '@/lib/app/playRetry';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { redeemReturnActive } from '@/lib/app/redeem';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { myGateTickers } from '@/lib/app/watchlist';
import { isAppInForeground } from '@/lib/native/appActivity';
import { fullScreenAds } from '@/services/fullScreenAdSession';
import { isStoreFlowActive, type PlanOffer } from '@/services/revenueCat';
import { prepareHardGate } from './HardGatePaywall';
import { subscribeCompetingSheet } from './useOneStock';
import { ProPaywall } from './ProPaywall';

type Plans = { offers: PlanOffer[]; annualOn: boolean };
type Sheet = Plans & { gateValue: GateValue; route: Day0Route };
type Props = { attempt: Day0Attempt; locale: string; pathname: string; resumes: number;
  session: OneStockSession | null };

// 무료 종목 준비 때의 가격·체험 자격은 표시 판정에 쓰지 않는다.
function prepare(locale: string, ticker: string | null) {
  return Promise.all([
    prepareHardGate(performance.now(), true),
    readGateValue(locale, false, myGateTickers(), ticker),
  ]);
}
const RETRY_MS = 30_000;
type Request = { locale: string; ticker: string | null; resumes: number; nextAt: number;
  pending: ReturnType<typeof prepare> | null };
const requests = new WeakMap<Day0Attempt, Request>();

// 같은 복귀의 진행 중 조회만 공유한다. 끝난 응답이나 이전 복귀의 자격은 재사용하지 않는다.
function requestDay0(attempt: Day0Attempt, locale: string, resumes: number, ticker: string | null) {
  const previous = requests.get(attempt);
  const now = performance.now();
  if (previous) {
    if (previous.pending && previous.resumes === resumes && previous.locale === locale && previous.ticker === ticker) {
      return previous.pending;
    }
    if (now < previous.nextAt) return previous.nextAt - now;
    if (previous.pending) return null;
  }
  const request: Request = { locale, resumes, ticker, nextAt: now + RETRY_MS, pending: null };
  // 8초 상한 뒤에도 실제 SDK 호출이 끝날 때까지 중복 요청을 막는다.
  request.pending = prepare(locale, ticker).finally(() => { request.pending = null; });
  requests.set(attempt, request);
  return request.pending;
}

function storage() {
  try { return window.localStorage; } catch { return null; }
}

function Day0Sheet({ locale, sheet, onClose }: { locale: string; sheet: Sheet; onClose(): void }) {
  useBannerSuppression(true);
  return <ProPaywall locale={locale} src="day0" day0Route={sheet.route} trialHead annualTrialDefault={sheet.annualOn}
    offers={sheet.offers} gateValue={sheet.gateValue} onClose={onClose} />;
}

export function Day0TrialPaywall({ attempt, locale, pathname, resumes, session }: Props) {
  const { loading, confirmedFree, tier } = useTier();
  const shared = useSyncExternalStore(storeProSignal.subscribe, storeProSignal.active, () => false);
  const { isPro } = useWatchlistPro();
  const entitled = tier === 'pro' || tier === 'elite' || shared || isPro;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { run } = attempt;
  const progress = oneStockProgress(run);
  const detailAt = progress.detailAt;
  const ticker = session?.ticker ?? null;

  useLayoutEffect(() => {
    if (entitled) setSheet(null);
    if (attempt.ended || !attempt.completed || loading) return;
    let clearSince: number | undefined;
    let lastAd = fullScreenAds.endedAt();
    let alive = true;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () => alive && !attempt.ended && hardGateRuns.current === run && attempt.resumes === resumes && shellPlatform() !== 'web';
    const report = (src: Day0Reason) => {
      if (attempt.reported.has(src)) return;
      attempt.reported.add(src);
      trackFunnel('fr_judge', { src });
    };
    const stop = (reason: Day0Reason) => {
      // 카드나 자격 응답이 없던 경우에만 다음 복귀 때 새 요청으로 다시 판정한다.
      attempt.ended = reason === 'd0_nocard' || reason === 'd0_trial' ? 'until_resume' : true;
      report(reason);
    };
    const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(check, ms); };
    // 카드·스토어 조회 도중 시트가 뜨거나 회차·권한·경로가 바뀔 수 있다. 표시 직전에도 같은 조건을 검사한다.
    function ready() {
      if (!active()) return false;
      if ((isDay0Dashboard(pathname) && progress.navigating) || session?.openingCard) { clearSince = undefined; return false; }
      const reason = day0Blocker({
        run, store: storage(), pro: entitled || getProSnapshot().isPro || storeProSignal.active(),
        adPass: adPassGranted(adPassDay()), pending: proPurchaseState.getSnapshot() || isStoreFlowActive(),
        otherPaywall: openedHardGateRuns.has(run) || paymentSeenThisLaunch(),
        foreground: !attempt.paused && isAppInForeground(),
        sheet: !!session?.ask || !!session?.gated || coveringSheet() || redeemReturnActive() ||
          fullScreenAds.isBusy() || !!document.querySelector('[aria-modal="true"]'),
      });
      if (reason === 'd0_bg' || reason === 'd0_sheet') {
        clearSince = undefined;
        report(reason);
        if (reason === 'd0_sheet') wait(400);
        return false;
      }
      if (reason === 'unavailable') { attempt.ended = true; return false; }
      if (reason) { stop(reason); return false; }
      const sync = foregroundSyncState();
      if (sync === 'pending') { wait(400); return false; }
      if (sync === 'failed') { stop('d0_trial'); return false; }
      if (!confirmedFree || (session && !session.available)) return false;
      const now = performance.now();
      if (lastAd !== fullScreenAds.endedAt()) {
        lastAd = fullScreenAds.endedAt();
        clearSince = undefined;
      }
      clearSince ??= now;
      const timing = day0Timing(pathname, session?.ticker ?? null, now - clearSince, progress, resumes > 0, now);
      if (!timing) { clearSince = undefined; return false; }
      if (timing.delay > 0) { wait(timing.delay); return false; }
      return timing.route;
    }
    async function check() {
      clearTimeout(timer);
      if (!ready() || checking) return;
      checking = true;
      try {
        const request = requestDay0(attempt, locale, resumes, ticker);
        if (typeof request === 'number') { wait(request); return; }
        if (!request) return stop('d0_trial');
        const [verified, card] = await withinDeadline(() => request, HARD_GATE_WAIT_MS);
        const route = ready();
        if (!route || currentOneStock() !== session) return;
        if (verified.decision === 'entitled') return stop('d0_pro');
        if (verified.decision !== 'gate' || !hasTrialOffer(verified.offers)) return stop('d0_trial');
        if (!card || card.locale !== locale || (card.expiresAt != null && card.expiresAt <= Date.now())) return stop('d0_nocard');
        if (!claimDay0(storage())) { attempt.ended = true; return; }
        attempt.ended = true;
        setSheet({ offers: verified.offers, annualOn: verified.annualOn, gateValue: card, route });
      } catch { if (active()) stop('d0_trial'); }
      finally { checking = false; }
    }
    const unsubscribe = subscribeCompetingSheet(check);
    let modal = !!document.querySelector('[aria-modal="true"]');
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      const next = !!document.querySelector('[aria-modal="true"]');
      if (modal !== next) { modal = next; void check(); }
    });
    observer?.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] });
    document.addEventListener('app:pause', check);
    document.addEventListener('app:resume', check);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      alive = false;
      unsubscribe();
      observer?.disconnect();
      clearTimeout(timer);
      document.removeEventListener('app:pause', check);
      document.removeEventListener('app:resume', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [attempt, run, locale, pathname, resumes, session, progress, detailAt, ticker, loading, confirmedFree, entitled, sheet]);

  // 12/15 관문 2차: 시트를 연 채 앱 밖에 다녀오면(외부 구매·자격 변화 가능) 결제 진행 중이 아닐 때 닫는다 — 확인 못 한 체험 제안은 남기지 않는다.
  useLayoutEffect(() => {
    if (!sheet) return;
    const close = () => {
      if (document.visibilityState === 'hidden' || keepPlayRetryOnReturn(sheet.offers) || proPurchaseState.getSnapshot() || isStoreFlowActive()) return;
      setSheet(null);
    };
    document.addEventListener('app:resume', close);
    document.addEventListener('visibilitychange', close);
    return () => {
      document.removeEventListener('app:resume', close);
      document.removeEventListener('visibilitychange', close);
    };
  }, [sheet]);

  return sheet && !entitled ? <Day0Sheet locale={locale} sheet={sheet} onClose={() => setSheet(null)} /> : null;
}
