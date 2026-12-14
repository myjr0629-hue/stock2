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
import { currentOneStock, oneStockProgress } from '@/lib/app/oneStock';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { redeemReturnActive } from '@/lib/app/redeem';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { myGateTickers } from '@/lib/app/watchlist';
import { isAppInForeground } from '@/lib/native/appActivity';
import { fullScreenAds } from '@/services/fullScreenAdSession';
import { isStoreFlowActive, type PlanOffer } from '@/services/revenueCat';
import { prepareHardGate } from './HardGatePaywall';
import { ProPaywall } from './ProPaywall';

type Sheet = { offers: PlanOffer[]; annualOn: boolean; gateValue: GateValue };
type Props = { attempt: Day0Attempt; locale: string; path: string; ticker: string | null };

function storage() {
  try { return window.localStorage; } catch { return null; }
}

function Day0Sheet({ locale, sheet, onClose }: { locale: string; sheet: Sheet; onClose(): void }) {
  useBannerSuppression(true);
  return <ProPaywall locale={locale} src="day0" trialHead annualTrialDefault={sheet.annualOn}
    offers={sheet.offers} gateValue={sheet.gateValue} onClose={onClose} />;
}

export function Day0TrialPaywall({ attempt, locale, path, ticker }: Props) {
  const { loading, confirmedFree, tier } = useTier();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { run, completedAt } = attempt;

  useLayoutEffect(() => {
    if (attempt.ended || completedAt == null || loading) return;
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
    const wait = (ms: number) => { timer = setTimeout(check, ms); };
    // 카드·스토어 조회 도중 시트가 뜨거나 회차·권한·경로가 바뀔 수 있다. 표시 직전에도 같은 조건을 검사한다.
    function ready() {
      if (!active()) return false;
      const stock = currentOneStock();
      const delay = day0Time(path, ticker, Date.now() - completedAt!);
      if (delay === null) return false;
      // 자동 열기와 같은 1.5초 동안 경로 커밋을 기다린다. 이동 취소로 남은 표식은 대기를 연장하지 않는다.
      const cardAt = oneStockProgress(run).day0CardAt;
      const navigating = !ticker && cardAt != null ? cardAt + 1500 - performance.now() : 0;
      if (delay > 0 || navigating > 0) { wait(Math.max(delay, navigating)); return false; }
      const reason = day0Blocker({
        run, store: storage(), pro: tier === 'pro' || tier === 'elite' || getProSnapshot().isPro || storeProSignal.active(),
        adPass: adPassGranted(adPassDay()), pending: proPurchaseState.getSnapshot() || isStoreFlowActive(),
        otherPaywall: openedHardGateRuns.has(run) || paymentSeenThisLaunch(),
        foreground: !paused && isAppInForeground(),
        sheet: !!stock?.ask || !!stock?.gated || coveringSheet() || redeemReturnActive() ||
          fullScreenAds.isBusy() || !!document.querySelector('[aria-modal="true"]'),
      });
      if (reason === 'd0_bg' || reason === 'd0_sheet') {
        report(reason);
        if (reason === 'd0_sheet') wait(400);
        return false;
      }
      if (reason) { stop(reason); return false; }
      if (!confirmedFree) return false;
      return true;
    }
    async function check() {
      clearTimeout(timer);
      if (checking || !ready()) return;
      checking = true;
      try {
        const [plans, card] = await Promise.all([
          withinDeadline(() => prepareHardGate(performance.now(), true), HARD_GATE_WAIT_MS),
          readGateValue(locale, false, myGateTickers(), ticker),
        ]);
        if (!ready()) return;
        if (plans.decision === 'entitled') return stop('d0_pro');
        if (plans.decision !== 'gate' || !hasTrialOffer(plans.offers)) return stop('d0_trial');
        if (!card || (card.expiresAt != null && card.expiresAt <= Date.now())) return stop('d0_nocard');
        if (!claimDay0(storage())) return stop('d0_seen');
        attempt.ended = true;
        setSheet({ offers: plans.offers, annualOn: plans.annualOn, gateValue: card });
      } catch { if (active()) stop('d0_trial'); }
      finally { checking = false; }
    }
    const pause = () => { paused = true; };
    const resume = () => { paused = false; void check(); };
    document.addEventListener('app:pause', pause);
    document.addEventListener('app:resume', resume);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('app:resume', resume);
      document.removeEventListener('visibilitychange', check);
    };
  }, [attempt, run, completedAt, locale, path, ticker, loading, confirmedFree, tier]);

  useEffect(() => { if (tier === 'pro' || tier === 'elite') setSheet(null); }, [tier]);
  return sheet ? <Day0Sheet locale={locale} sheet={sheet} onClose={() => setSheet(null)} /> : null;
}
