'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { wlUI } from '@/lib/app/watchlistUI';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { useWatchlistPro } from '@/lib/app/proEntitlement';
import type { PlanOffer } from '@/services/revenueCat';
import type { GateValue } from '@/lib/app/gateValue';
import type { AdPassOffer, HardGateSource } from '@/lib/app/hardGateAdPass';
import { useHardGateReward } from './useHardGateReward';
import type { AskAction, AskMoment, OneStockSession } from '@/lib/app/oneStock';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { useTier } from '@/contexts/TierContext';
import { useGateExitOffer } from './useGateExitOffer';
import { ProPaywall } from './ProPaywall';

export { currentPro, prepareHardGate } from '@/lib/app/hardGateStore';

export function HardGatePaywall({ gateAsk = false, onGateShown, s1, locale, offers, annualOn, onDone, gateValue, oneStockTicker, ask, askSession, adPassOffer = null, visible = true, src = 'hard_gate' }: {
  gateAsk?: boolean;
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
  return <ProPaywall gateAsk={gateAsk} onGateShown={onGateShown} gateExit={shellPlatform() === 'android' || shellPlatform() === 'ios' ? gateExit : undefined} dashboardAsk={ask === 'c'} onAskAction={ask ? recordAsk : undefined} dismissAsk={ask === 'a' || ask === 'c' ? askSession?.dismissAsk : undefined} {...(pendingBell && { onProConfirmed: onDone })} hardGate gateValue={gateValue} oneStockTicker={oneStockTicker} gateVisible={visible} adPass={adPass} locale={locale} src={src} trialHead annualTrialDefault={annualOn} offers={offers} onClose={onDone} />;
}
