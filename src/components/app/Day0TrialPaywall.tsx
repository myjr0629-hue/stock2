'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { claimDay0, day0Blocker, day0Target, day0Time, type Day0Attempt, type Day0Reason } from '@/lib/app/day0';
import { hasTrialOffer } from '@/lib/app/firstRunPaywall';
import { paymentSeenThisLaunch, trackFunnel } from '@/lib/app/funnelBeacon';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { readGateValue, type GateValue } from '@/lib/app/gateValue';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { hardGateRuns, openedHardGateRuns } from '@/lib/app/hardGateDelay';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { currentOneStock, oneStockProgress, type OneStockSession } from '@/lib/app/oneStock';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { redeemReturnActive } from '@/lib/app/redeem';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { myGateTickers } from '@/lib/app/watchlist';
import { isAppInForeground } from '@/lib/native/appActivity';
import { fullScreenAds } from '@/services/fullScreenAdSession';
import { isStoreFlowActive, type PlanOffer } from '@/services/revenueCat';
import { currentPro } from './HardGatePaywall';
import { subscribeCompetingSheet } from './useOneStock';
import { ProPaywall } from './ProPaywall';

type Sheet = { offers: PlanOffer[]; annualOn: boolean; gateValue: GateValue };
type Props = { attempt: Day0Attempt; locale: string; session: OneStockSession; plans: Pick<Sheet, 'offers' | 'annualOn'> };

// 상품과 연간 스위치는 무료 세션에서 이미 받았다. 카드와 최신 PRO 확인도 회차당 한 번만 시작한다.
function prepare(locale: string, ticker: string | null) {
  return Promise.all([
    withinDeadline(() => currentPro(true), HARD_GATE_WAIT_MS).catch(() => null),
    readGateValue(locale, false, myGateTickers(), ticker),
  ]);
}
const requests = new WeakMap<Day0Attempt, ReturnType<typeof prepare>>();

function storage() {
  try { return window.localStorage; } catch { return null; }
}

function Day0Sheet({ locale, sheet, onClose }: { locale: string; sheet: Sheet; onClose(): void }) {
  useBannerSuppression(true);
  return <ProPaywall locale={locale} src="day0" trialHead annualTrialDefault={sheet.annualOn}
    offers={sheet.offers} gateValue={sheet.gateValue} onClose={onClose} />;
}

export function Day0TrialPaywall({ attempt, locale, session, plans }: Props) {
  const { loading, confirmedFree, tier } = useTier();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { run } = attempt;

  useLayoutEffect(() => {
    if (attempt.ended || !attempt.completed || loading) return;
    const progress = oneStockProgress(run);
    let clearSince: number | undefined;
    let lastAd = fullScreenAds.endedAt();
    let alive = true;
    let checking = false;
    let paused = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () => alive && !attempt.ended && hardGateRuns.current === run && day0Target(run, shellPlatform());
    const report = (src: Day0Reason) => {
      if (attempt.reported.has(src)) return;
      attempt.reported.add(src);
      trackFunnel('fr_judge', { src });
    };
    const stop = (reason: Day0Reason) => { attempt.ended = true; report(reason); };
    const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(check, ms); };
    // 카드·스토어 조회 도중 시트가 뜨거나 회차·권한·경로가 바뀔 수 있다. 표시 직전에도 같은 조건을 검사한다.
    function ready() {
      if (!active()) return false;
      if (progress.navigating || session.openingCard) { clearSince = undefined; return false; }
      const reason = day0Blocker({
        run, store: storage(), pro: tier === 'pro' || tier === 'elite' || getProSnapshot().isPro || storeProSignal.active(),
        adPass: adPassGranted(adPassDay()), pending: proPurchaseState.getSnapshot() || isStoreFlowActive(),
        otherPaywall: openedHardGateRuns.has(run) || paymentSeenThisLaunch(),
        foreground: !paused && isAppInForeground(),
        sheet: !!session.ask || session.gated || coveringSheet() || redeemReturnActive() ||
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
      if (!confirmedFree || !session.available) return false;
      // 마운트는 권한 응답·자동 열기 판정이 끝난 대시보드에서만 유지된다.
      const now = performance.now();
      if (lastAd !== fullScreenAds.endedAt()) {
        lastAd = fullScreenAds.endedAt();
        clearSince = undefined;
      }
      clearSince ??= now;
      const delay = day0Time(window.location.pathname, session.ticker, now - clearSince, progress.detailTicker);
      if (delay === null) { clearSince = undefined; return false; }
      if (delay > 0) { wait(delay); return false; }
      return true;
    }
    async function check() {
      clearTimeout(timer);
      if (!ready() || checking) return;
      checking = true;
      try {
        if (!hasTrialOffer(plans.offers)) return stop('d0_trial');
        const pending = requests.get(attempt) ?? prepare(locale, session.ticker);
        requests.set(attempt, pending);
        const [pro, card] = await pending;
        if (!ready() || currentOneStock() !== session) return;
        if (pro === true) return stop('d0_pro');
        if (pro !== false) return stop('d0_trial');
        if (!card || card.locale !== locale || (card.expiresAt != null && card.expiresAt <= Date.now())) return stop('d0_nocard');
        if (!claimDay0(storage())) { attempt.ended = true; return; }
        attempt.ended = true;
        setSheet({ offers: plans.offers, annualOn: plans.annualOn, gateValue: card });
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
    const pause = () => { paused = true; void check(); };
    const resume = () => { paused = false; void check(); };
    document.addEventListener('app:pause', pause);
    document.addEventListener('app:resume', resume);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      alive = false;
      unsubscribe();
      observer?.disconnect();
      clearTimeout(timer);
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('app:resume', resume);
      document.removeEventListener('visibilitychange', check);
    };
  }, [attempt, run, locale, session, plans, loading, confirmedFree, tier, sheet]);

  useEffect(() => { if (tier === 'pro' || tier === 'elite') setSheet(null); }, [tier]);
  return sheet ? <Day0Sheet locale={locale} sheet={sheet} onClose={() => setSheet(null)} /> : null;
}
