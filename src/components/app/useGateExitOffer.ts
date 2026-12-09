'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { claimGateExitOffer, prepareGateExitOffer } from '@/services/gateExitOffer';
import type { ExpiredOffer } from '@/services/revenueCat';

export function useGateExitOffer(eligible: boolean) {
  const [offer, setOffer] = useState<ExpiredOffer | null>(null);
  const allowed = useRef(false);
  const displayed = useRef(offer);
  const attempt = useRef<{ fallback?: () => void } | null>(null);
  useLayoutEffect(() => {
    allowed.current = eligible;
    displayed.current = eligible ? offer : null;
    if (!eligible) setOffer(null);
  }, [eligible, offer]);
  useLayoutEffect(() => () => { allowed.current = false; attempt.current = null; }, []);

  const stillEligible = () => allowed.current && !storeProSignal.active() && !getProSnapshot().isPro;
  function tryOpen(fallback?: () => void) {
    if (!stillEligible()) { fallback?.(); return; }
    // Play 취소의 조회 도중 X를 눌러도 같은 응답을 쓰고, off면 원래 X 동작을 한다.
    if (attempt.current) {
      if (fallback) attempt.current.fallback = fallback;
      return;
    }
    const current = attempt.current = { fallback };
    const live = () => attempt.current === current && stillEligible();
    void prepareGateExitOffer(live).then(result => {
      if (attempt.current !== current) return;
      attempt.current = null;
      if (result && stillEligible() && claimGateExitOffer()) setOffer(result);
      else current.fallback?.();
    });
  }
  return { offer: eligible ? offer : null, stillShowing: (shown: ExpiredOffer) => displayed.current === shown && stillEligible(),
    tryOpen, dismiss: () => setOffer(null),
    invalidate: () => { attempt.current = null; } };
}
