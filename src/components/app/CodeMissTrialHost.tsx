'use client';

import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { readAnnualTrialSwitch } from '@/lib/app/annualTrialDefault';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { CODE_MISS_EVENT, redeemReturnActive } from '@/lib/app/redeem';
import { ONBOARDED_KEY } from '@/lib/app/trialAnnounce';
import { fetchProStatus, isStoreFlowActive, rawProOffers, withTrialsStatus, type PlanOffer } from '@/services/revenueCat';
import type { ProPaywall } from './ProPaywall';

const shownKey = 'signumhq.code_miss.shown_at';
const day = 24 * 60 * 60 * 1000;

function skipReason() {
  if (getProSnapshot().isPro || storeProSignal.active()) return 'cm_pro';
  if (proPurchaseState.getSnapshot() || isStoreFlowActive()) return 'cm_busy';
  try {
    if (document.documentElement.classList.contains('app-onboarding-open') ||
        window.localStorage.getItem(ONBOARDED_KEY) !== 'accepted') return 'cm_onb';
    if (coveringSheet() || document.visibilityState !== 'visible' || document.querySelector('[aria-modal="true"]')) return 'cm_sheet';
    const last = window.localStorage.getItem(shownKey);
    if (last !== null && Date.now() - Number(last) < day) return 'cm_day';
  } catch { return 'cm_store'; }
  return null;
}

type Offer = { Sheet: typeof ProPaywall; offers: PlanOffer[]; annualOn: boolean; pathname: string };

export function CodeMissTrialHost() {
  const locale = useLocale();
  const pathname = usePathname();
  const { tier, isLoggedIn, loading } = useTier();
  const accountPro = isLoggedIn && (tier === 'pro' || tier === 'elite');
  const [offer, setOffer] = useState<Offer | null>(null);
  useBannerSuppression(!!offer && offer.pathname === pathname);

  useEffect(() => {
    let active = true;
    setOffer(null);
    const check = async () => {
      const before = accountPro ? 'cm_pro' : loading ? 'cm_unknown' : skipReason();
      if (before) { trackFunnel('fr_judge', { src: before }); return; }
      try {
        const [trials, annualOn, { ProPaywall: Sheet }] = await Promise.all([
          rawProOffers().then(withTrialsStatus), readAnnualTrialSwitch(), import('./ProPaywall'),
        ]);
        if (!active) return;
        if (!trials.list.some(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0 && p.priceString)) {
          trackFunnel('fr_judge', { src: trials.unknown ? 'cm_unknown' : 'cm_noelig' });
          return;
        }
        const pro = await fetchProStatus();
        if (!active) return;
        const reason = pro ? 'cm_pro' : redeemReturnActive() ? 'cm_sheet' : skipReason();
        if (reason) { trackFunnel('fr_judge', { src: reason }); return; }
        const stamp = String(Date.now());
        try {
          window.localStorage.setItem(shownKey, stamp);
          if (window.localStorage.getItem(shownKey) !== stamp) throw Error();
        } catch { trackFunnel('fr_judge', { src: 'cm_store' }); return; }
        setOffer({ Sheet, offers: trials.list, annualOn, pathname });
      } catch { if (active) trackFunnel('fr_judge', { src: 'cm_unknown' }); }
    };
    document.addEventListener(CODE_MISS_EVENT, check);
    return () => { active = false; document.removeEventListener(CODE_MISS_EVENT, check); };
  }, [pathname, accountPro, loading]);

  if (!offer || accountPro || loading || offer.pathname !== pathname) return null;
  return <offer.Sheet locale={locale} src="code_miss" trialHead annualTrialDefault={offer.annualOn}
    offers={offer.offers} onClose={() => setOffer(null)} />;
}
