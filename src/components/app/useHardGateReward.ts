'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { adPassCapped, adPassDay, canOfferAdPass, completedAdPassAds, recordAdPassReward, recordGateView, type AdPassOffer, type HardGateSource } from '@/lib/app/hardGateAdPass';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { isStoreFlowActive } from '@/services/revenueCat';

const labelByLocale = {
  ko: '광고 보고 오늘 하루 이용', en: 'Watch an ad to use today', ja: '広告を見て今日だけ利用',
};

export function useHardGateReward(offer: AdPassOffer | null, visible: boolean, src: HardGateSource, locale: string) {
  const day = offer?.day ?? null;
  const currentOffer = useRef(offer);
  const view = useRef<string | null>(null);
  const impression = useRef<string | null>(null);
  const cappedOn = useRef<string | null>(null);
  const attempt = useRef<object | null>(null);
  const [counted, setCounted] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = visible && day !== null;
  const eligible = enabled && day !== null && day === counted && canOfferAdPass(day);
  useEffect(() => {
    if (!visible) return;
    const count = () => {
      const today = adPassDay();
      if (document.visibilityState === 'hidden' || view.current === today) return;
      view.current = today;
      setCounted(recordGateView(today) ? today : null);
    };
    count();
    document.addEventListener('visibilitychange', count);
    return () => document.removeEventListener('visibilitychange', count);
  }, [day, visible]);
  useEffect(() => {
    if (eligible && impression.current !== day) {
      impression.current = day;
      trackFunnel('hg_adpass_show', { src });
    }
  }, [eligible, day, src]);
  const capped = enabled && day !== null && day === counted && adPassCapped(day);
  useEffect(() => {
    if (capped && cappedOn.current !== day) {
      cappedOn.current = day;
      trackFunnel('hg_adpass_cap', { src });
    }
  }, [capped, day, src]);

  useLayoutEffect(() => { currentOffer.current = offer; }, [offer]);
  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      if (attempt.current) trackFunnel('hg_adpass_fail', { src });
      attempt.current = null;
    };
  }, [enabled, day, src]);

  function finish(id: object, earned: boolean, failureCode?: 'unavailable') {
    if (attempt.current !== id) return;
    attempt.current = null;
    const config = currentOffer.current;
    const result = earned && config && config.day === day ? recordAdPassReward(config, src) : 'failed';
    if (result === 'failed') trackFunnel('hg_adpass_fail', { src, code: failureCode });
    else trackFunnel('hg_adpass_ad', { src });
    if (result === 'granted') trackFunnel('hg_adpass_ok', { src });
    setBusy(false);
  }
  function startBlock() {
    if (attempt.current) return 'blocked_attempt';
    if (!eligible) return 'blocked_ineligible';
    if (day !== adPassDay()) return 'blocked_day';
    if (!canOfferAdPass(day)) return 'blocked_offer';
    if (proPurchaseState.getSnapshot()) return 'blocked_pending';
    if (isStoreFlowActive()) return 'blocked_store_flow';
    return null;
  }
  async function start() {
    const code = startBlock();
    if (code) {
      trackFunnel('hg_adpass_fail', { src, code });
      return;
    }
    const id = {};
    attempt.current = id;
    setBusy(true);
    trackFunnel('hg_adpass_start', { src });
    try {
      const { adManager } = await import('@/services/adManager');
      if (attempt.current !== id) return;
      const result = await adManager.showGateRewarded(() => attempt.current === id);
      // ★11/30 관문 하루 이용은 «실제 보상형 광고 시청»만 인정한다 — 광고 미공급 때 30초 대체 창으로 통과시키면
      //   광고 수익 0 인 무료 입장이 돼 관문이 약해진다(대표 «굉장히 귀찮고 비싸야»). 미공급 = 실패, 관문 유지.
      finish(id, result === 'earned', result === 'unavailable' ? result : undefined);
    } catch {
      finish(id, false);
    }
  }
  const copy = labelByLocale[locale === 'ko' || locale === 'ja' ? locale : 'en'];
  const label = offer ? `${copy} (${completedAdPassAds(offer.day)}/${offer.required})` : copy;
  return { eligible, busy, start, label };
}
