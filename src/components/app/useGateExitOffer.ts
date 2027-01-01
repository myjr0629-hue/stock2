'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { claimGateExitOffer, prepareGateExitOffer } from '@/services/gateExitOffer';
import type { ExpiredOffer } from '@/services/revenueCat';

// 관문이 처음 자격 상태로 보일 때 스위치·고객·Play 옵션을 «한 번만» 미리 읽는다.
// 거절(X·뒤로가기·Play 취소) 순간에는 기다리지 않는다 — 준비된 할인이 없으면 바로 원래 동작(main 과 같음).
export function useGateExitOffer(eligible: boolean) {
  const [offer, setOffer] = useState<ExpiredOffer | null>(null);
  const [prepared, setPrepared] = useState(false); // 준비가 끝났다 — 체험을 이미 쓴 사람에게 거절 전에 먼저 보일 때만 쓴다
  const allowed = useRef(false);
  const displayed = useRef(offer);
  const ready = useRef<ExpiredOffer | null>(null);
  const started = useRef(false);
  const alive = useRef(true);
  const stillEligible = () => alive.current && allowed.current && !storeProSignal.active() && !getProSnapshot().isPro;
  useLayoutEffect(() => {
    allowed.current = eligible;
    // 관문이 잠시 숨겨져도(약관·개인정보 화면) 고른 할인은 지우지 않는다 — 표시만 자격에 따른다.
    displayed.current = eligible ? offer : null;
    if (eligible && !started.current) {
      started.current = true;
      void prepareGateExitOffer(stillEligible).then(result => { if (alive.current) { ready.current = result; setPrepared(!!result); } });
    }
  }, [eligible, offer]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; allowed.current = false; ready.current = null; started.current = false; };
  }, []);

  /** 동기 판정 — 준비된 할인을 지금 보일 수 있으면 보이고 true, 아니면 fallback 을 바로 부른다. */
  function tryOpen(fallback?: () => void, canShow: () => boolean = () => true): boolean {
    const waiting = ready.current;
    if (waiting && stillEligible() && canShow() && claimGateExitOffer()) {
      ready.current = null;
      setOffer(waiting);
      return true;
    }
    fallback?.();
    return false;
  }
  return { offer: eligible ? offer : null, stillShowing: (shown: ExpiredOffer) => displayed.current === shown && stillEligible(),
    prepared, tryOpen, dismiss: () => setOffer(null) };
}
