import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { couponGuide } from '@/lib/app/couponGuide';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { isAppInForeground } from '@/lib/native/appActivity';
import { getProOffers, isStoreFlowActive, type PlanOffer } from '@/services/revenueCat';

function trialKey(offer: PlanOffer | null) {
  const product = offer?.pkg?.product?.identifier;
  if (!offer || offer.plan === 'lifetime' || !product || !offer.priceString?.trim() || !(Number(offer.trialDays) > 0)) return null;
  return JSON.stringify([offer.plan, product, offer.trialDays, offer.priceString]);
}

function record(src: 'hg_restore_none' | 'hg_restore_focus' | 'hg_restore_cta') {
  void import('@/lib/app/funnel').then(m => m.trackFunnel('fr_judge', { src })).catch(() => {});
}

export function useRestoreTrialFocus(regularIos: boolean, selected: PlanOffer | null, busy: boolean,
  cta: RefObject<HTMLButtonElement | null>, onTop: () => boolean) {
  const key = regularIos ? trialKey(selected) : null;
  const used = useRef(false);
  const attributed = useRef<string | null>(null);
  const sequence = useRef(0);
  const [request, setRequest] = useState<number | null>(null);
  const clear = useCallback(() => {
    sequence.current++;
    attributed.current = null;
  }, []);
  // 플랜·관문 변경과 언마운트 뒤에는 앞선 복원 결과를 쓰지 않는다.
  useLayoutEffect(() => clear, [key, clear]);

  const begin = () => {
    clear();
    const id = sequence.current;
    return () => {
      if (!regularIos) return;
      record('hg_restore_none');
      if (key && !used.current && id === sequence.current) setRequest(id);
    };
  };

  // 복원 중 잠겼던 버튼이 다시 활성화된 커밋에서만 시작한다. 조회는 화면을 잠그지 않는다.
  useLayoutEffect(() => {
    if (request === null || request !== sequence.current || !key || used.current) return;
    const available = () => request === sequence.current && isAppInForeground() && onTop() &&
      !couponGuide.getSnapshot() && !getProSnapshot().isPro && !storeProSignal.active() &&
      !proPurchaseState.getSnapshot() && !isStoreFlowActive() && cta.current && !cta.current.disabled;
    if (busy || !available()) { clear(); return; }
    void withinDeadline(async () => {
      const { confirmedNonProNow, redeemReturnActive } = await import('@/lib/app/redeem');
      if (redeemReturnActive() || !available()) return false;
      const offers = await getProOffers();
      if (!offers.some(p => trialKey(p) === key) || !available()) return false;
      return await confirmedNonProNow() && !redeemReturnActive();
    }, 5000).then(ok => {
      const button = cta.current;
      if (!ok || !button || used.current || !available()) return;
      button.focus({ preventScroll: true });
      if (document.activeElement !== button) return;
      button.scrollIntoView?.({ block: 'nearest' });
      used.current = true;
      attributed.current = key;
      record('hg_restore_focus');
    }).catch(() => {});
    return clear;
  }, [request, key, busy, cta, onTop, clear]);

  const tap = () => {
    if (key && attributed.current === key && !busy) record('hg_restore_cta');
    clear();
  };
  return { begin, clear, tap, used };
}
