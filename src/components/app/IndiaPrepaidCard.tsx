import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { isPrepaidSkipReason, type PrepaidHiddenReason, type PrepaidSkipReason } from '@/lib/app/funnelSchema';
import { indiaPrepaidCopy } from '@/lib/app/indiaPrepaidCopy';
import { buyIndiaPrepaid, loadIndiaPrepaid, type IndiaPrepaidOffer } from '@/services/indiaPrepaid';
import s from './IndiaPrepaid.module.css';
import paywall from './ProPaywall.module.css';

export function IndiaPrepaidCard({ locale, dismiss, shown, hiddenReported, paywallOpen, busy, onStart, onError }: {
  locale: keyof typeof indiaPrepaidCopy;
  dismiss: () => void;
  shown: { current: boolean };
  hiddenReported: { current: boolean };
  paywallOpen: () => boolean;
  busy: boolean;
  onStart: () => void;
  onError: () => void;
}) {
  const [offer, setOffer] = useState<IndiaPrepaidOffer | null>(null);
  const panel = useRef<HTMLElement>(null);
  const latestTap = useRef(0);
  const inflight = useRef(false);

  useEffect(() => {
    let live = true;
    let loaded: IndiaPrepaidOffer | null = null;
    const present = () => {
      if (live && loaded && document.visibilityState === 'visible') setOffer(loaded);
    };
    const reportHidden = (reason: PrepaidSkipReason | Exclude<PrepaidHiddenReason, 'mismatch'> | 'prepaid_hidden_mismatch') => {
      if (!live || hiddenReported.current) return;
      hiddenReported.current = true;
      if (isPrepaidSkipReason(reason)) trackFunnel('prepaid_skip', { src: 'other', reason });
      // Offering/package/product problems keep the existing prepaid_hidden_mismatch total.
      else trackFunnel('prepaid_hidden_mismatch', { src: 'other', reason: reason === 'prepaid_hidden_mismatch' ? 'mismatch' : reason });
    };
    void loadIndiaPrepaid().then(result => {
      if (!live) return;
      if (typeof result === 'string') reportHidden(result);
      else { loaded = result; present(); }
    }).catch(() => reportHidden('error'));
    document.addEventListener('visibilitychange', present);
    return () => { live = false; document.removeEventListener('visibilitychange', present); };
  }, [hiddenReported]);

  useLayoutEffect(() => {
    if (offer && panel.current && !shown.current) {
      shown.current = true;
      panel.current.scrollIntoView({ block: 'nearest' });
      trackFunnel('prepaid_shown', { src: 'other' });
    }
  }, [offer, shown]);

  useLayoutEffect(() => {
    if (!offer) return;
    const onBack = (event: Event) => {
      const card = panel.current;
      if (event.defaultPrevented || !card?.getClientRects().length || card.closest('[inert]')) return;
      const gate = document.querySelector('[data-hard-gate]');
      if (gate && !gate.contains(card)) return;
      event.preventDefault();
      latestTap.current++;
      dismiss();
    };
    document.addEventListener('app:prepaid-back', onBack);
    return () => document.removeEventListener('app:prepaid-back', onBack);
  }, [offer, dismiss]);

  if (!offer) return null;
  const t = indiaPrepaidCopy[locale];
  async function buy(selected: IndiaPrepaidOffer) {
    // 한 번에 한 요청만: 연속 탭이 재조회를 겹쳐 부르거나 이전 탭의 실패가 현재 결제의 실패로 보이지 않게 한다.
    if (busy || inflight.current) return;
    const tap = ++latestTap.current;
    const purchase = buyIndiaPrepaid(selected, () => tap === latestTap.current && !!panel.current && paywallOpen());
    if (!purchase) return;
    inflight.current = true;
    onStart();
    trackFunnel('prepaid_tap', { src: 'other' });
    let result: Awaited<typeof purchase>;
    try { result = await purchase; } finally { inflight.current = false; }
    if (!result) return;
    trackFunnel(result, { src: 'other' });
    if (tap !== latestTap.current || !panel.current) return;
    if (result === 'prepaid_error') onError();
    else dismiss();
  }

  return <section ref={panel} className={s.prepaid} data-india-prepaid aria-label={t.title}>
    <h3>{t.title}</h3>
    <button type="button" className={s.prepaidOption} disabled={busy} onClick={() => void buy(offer)}>
      {t.prepaid.replace('{price}', offer.priceString)}
    </button>
    <button type="button" className={paywall.link} data-prepaid-back disabled={busy} onClick={dismiss}>{t.back}</button>
  </section>;
}
