'use client';

import { useEffect, useRef, useState } from 'react';
import { isNativeApp, openExternalUrl } from '@/lib/native/capacitorBridge';
import { canPresentCancelReason, type CancelReasonCode } from '@/lib/app/cancelReason';
import { claimPriceOffer, priceOfferCta } from '@/lib/app/priceOffer';
import { expiredOfferCopy } from '@/lib/app/expiredOffer';
import { trackFunnel } from '@/lib/app/funnel';
import { buyPriceOffer, preparePriceAnswer, type PreparedPriceOffer } from '@/services/priceOffer';
import { useProStatus } from '@/hooks/useProStatus';
import { CancelReasonSheet } from './CancelReasonSheet';
import { afterSheetHistory, BottomSheet } from './watchlist/BottomSheet';
import p from './ProPaywall.module.css';

type Props = { locale: string; preview: boolean; expectedPeriod?: string; onDone: (button: boolean) => void };

export function CancelReasonFlow({ locale, preview, expectedPeriod, onDone }: Props) {
  const [answered, setAnswered] = useState(false);
  const [prepared, setPrepared] = useState<PreparedPriceOffer | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const finish = (button: boolean, code?: CancelReasonCode | 'skip') => {
    if (!isNativeApp || preview || code !== 'price') { onDone(button); return; }
    setAnswered(true);
    void Promise.all([preparePriceAnswer(expectedPeriod).catch(() => null), afterSheetHistory()]).then(([value]) => {
      if (!alive.current) return;
      if (value && canPresentCancelReason()) setPrepared(value);
      else {
        if (value) trackFunnel('price_offer_skip', { src: 'po_held' });
        onDone(button);
      }
    });
  };
  if (prepared) return <ActivePriceCard locale={locale} prepared={prepared} onClose={() => onDone(true)} />;
  return answered ? null : <CancelReasonSheet locale={locale} preview={preview} onDone={finish} />;
}

export function ActivePriceCard({ locale, prepared, onClose }: { locale: string; prepared: PreparedPriceOffer; onClose: () => void }) {
  const { purchaseOffer, purchasePending } = useProStatus(locale);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const tapped = useRef(false);
  const open = useRef(true);
  const shown = useRef(false);
  useEffect(() => {
    open.current = true;
    if (!shown.current) {
      if (document.visibilityState !== 'visible' || !claimPriceOffer(prepared.key)) { onClose(); return; }
      shown.current = true;
      trackFunnel('price_offer_shown', { src: 'trial_off' });
    }
    return () => { open.current = false; };
  }, [prepared, onClose]);
  const close = () => { open.current = false; onClose(); };
  const buy = async () => {
    if (!shown.current || tapped.current || purchasePending) return;
    tapped.current = true;
    setBusy(true);
    setFailed(false);
    const result = await buyPriceOffer(prepared, 'trial_off', purchaseOffer, () => open.current);
    if (!open.current) return;
    if (result.ok) { close(); return; }
    tapped.current = false;
    setBusy(false);
    setFailed(!result.busy && !result.cancelled);
  };
  const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
  const copy = expiredOfferCopy(loc);
  const labels = {
    ko: { title: 'SIGNUM PRO 월간 첫 달 할인', billing: '할인 시작일과 결제일은 스토어 확인 화면에서 확인하세요.', terms: '이용약관', privacy: '개인정보처리방침' },
    ja: { title: 'SIGNUM PRO 月額・初月割引', billing: '割引開始日と請求日はストアの確認画面でご確認ください。', terms: '利用規約', privacy: 'プライバシーポリシー' },
    en: { title: 'SIGNUM PRO monthly offer', billing: 'Check the offer start date and billing date on the store confirmation screen.', terms: 'Terms of Use', privacy: 'Privacy Policy' },
  }[loc];
  const { priceString, regularPriceString } = prepared.offer;
  return <div onClick={e => e.stopPropagation()}>
    <BottomSheet open onClose={close} closeLabel={locale === 'ko' ? '닫기' : locale === 'ja' ? '閉じる' : 'Close'}>
      {({ titleId }) => <>
        <h2 id={titleId} tabIndex={-1} className={p.title}>{labels.title}</h2>
        <p className={p.fine}>{copy.fine(priceString, regularPriceString)} {labels.billing}</p>
        <button type="button" className={p.cta} disabled={busy || purchasePending} onClick={buy}>{priceOfferCta(locale, priceString)}</button>
        {failed && <p role="status" className={p.note}>{locale === 'ko' ? '할인 구독을 완료하지 못했습니다.' : locale === 'ja' ? '割引での登録を完了できませんでした。' : 'The discounted subscription could not be completed.'}</p>}
        <div className={p.links}>
          {(['terms', 'privacy'] as const).map(path => <button type="button" className={p.link} key={path}
            onClick={() => { void openExternalUrl(`https://www.signumhq.com/${loc}/${path}`); }}>{labels[path]}</button>)}
        </div>
      </>}
    </BottomSheet>
  </div>;
}
