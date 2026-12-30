'use client';

import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useBackToClose, useLayer } from '@/components/app/watchlist/BottomSheet';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { trackFunnel } from '@/lib/app/funnel';
import { localDay, markGateDay } from '@/lib/app/gatePaywall';
import { annualSwitchCopy, billingFixCopy, consentFixCopy, markPaidShown, paidCopy, type PaidPeriod } from '@/lib/app/paidRenewalOff';
import { scheduleTrialOffExpiry } from '@/lib/app/trialOffLifecycle';
import { paidSheetBlocked, watchPaidRenewal } from '@/services/paidRenewalOff';
import p from './ProPaywall.module.css';
import s from './GiftAnnounceSheet.module.css';

export function PaidRenewalOffSheet({ view, locale, onClose, onManage }: {
  view: PaidPeriod; locale: string; onClose: () => void; onManage: () => void;
}) {
  const copy = view.billing ? view.billing.consent ? consentFixCopy(locale) : billingFixCopy(locale, view.expiresAt) : view.annual ? annualSwitchCopy(locale, view.expiresAt, view.annual) : paidCopy(locale, view.expiresAt);
  const title = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const marked = useRef(false);
  useBackToClose(true, onClose);
  useBannerSuppression(true);
  const isTop = useLayer(true, onClose, sheet);

  useLayoutEffect(() => {
    if (!marked.current) {
      if (document.visibilityState !== 'visible' || paidSheetBlocked() || !markPaidShown(localStorage, view, Date.now())) {
        onClose();
        return;
      }
      marked.current = true;
      markGateDay(localDay());
      trackFunnel(view.billing ? 'bill_fix_show' : view.annual ? 'annual_sw_show' : 'paid_off_show', { src: 'paid_renewoff' });
    }
    return watchPaidRenewal(view, onClose);
  }, [view, onClose]);
  useEffect(() => {
    const cancel = scheduleTrialOffExpiry(view.expiresAt, onClose);
    const focus = window.setTimeout(() => close.current?.focus({ preventScroll: true }), 40);
    return () => { cancel(); window.clearTimeout(focus); };
  }, [view, onClose]);

  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !isTop()) return;
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  return <div className={p.overlay} data-testid="paid-off-notice">
    <div ref={sheet} className={`${p.sheet} ${s.box}`} role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={trapTab}>
      <div className={p.head}>
        <span className={p.eyebrow}>SIGNUM PRO</span>
        <h1 className={p.title} id={title}>{copy.title}</h1>
        <p className={`${p.lede} ${s.lede}`}>{copy.body}</p>
      </div>
      <button type="button" className={`${p.cta} ${s.cta}`} onClick={onManage}>{copy.manage}</button>
      <button ref={close} type="button" className={p.close} style={{ position: 'static', width: '100%' }} onClick={onClose}>{copy.close}</button>
    </div>
  </div>;
}
