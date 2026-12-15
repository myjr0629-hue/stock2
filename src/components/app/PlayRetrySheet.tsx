'use client';

import { useLayoutEffect, useRef } from 'react';
import type { GateLocale, PlayCancelReason } from '@/lib/app/funnelSchema';
import s from './PlayRetrySheet.module.css';

const COPY = {
  ko: {
    question: '결제를 취소한 이유가 있나요?',
    payment: '결제 수단이 없어요', price: '가격이 부담돼요',
    more: '아직 더 써 보고 싶어요', other: '기타 / 닫기',
    alternatives: 'Google Play는 국가에 따라 카드 외에 Play 잔액, 통신사 결제, PayPal 등도 지원합니다.',
    manage: 'Play 결제 수단 관리', retry: '다시 시도', close: '닫기',
  },
  en: {
    question: 'Why did you cancel?',
    payment: 'I don’t have a payment method', price: 'It costs too much',
    more: 'I’d like more time to try it', other: 'Other / Close',
    alternatives: 'Depending on your country, Google Play also accepts Play balance, carrier billing or PayPal.',
    manage: 'Manage Play payment methods', retry: 'Try again', close: 'Close',
  },
  ja: {
    question: '決済をキャンセルした理由は？',
    payment: '支払い方法がない', price: '料金が高い',
    more: 'もう少し試してみたい', other: 'その他 / 閉じる',
    alternatives: 'Google Play では、国によってカードのほかに Play 残高、キャリア決済、PayPal なども利用できます。',
    manage: 'Play のお支払い方法を管理', retry: 'もう一度試す', close: '閉じる',
  },
};

export type RetryReason = 'payment' | 'price';

export function PlayRetrySheet({ locale, reason, annual, blocked, waiting, choose, manage, retry, close }: {
  locale: GateLocale;
  reason?: RetryReason;
  annual?: { price: string; terms: string; cta: string };
  blocked: boolean;
  waiting: boolean;
  choose: (choice: PlayCancelReason) => void;
  manage: () => void;
  retry: () => void;
  close: () => void;
}) {
  const t = COPY[locale];
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, [reason]);
  if (reason === 'price' && !annual) return null;
  return (
    <div className={s.retryShade} data-play-retry="">
      <section className={s.retryPanel} aria-labelledby="play-retry-title">
        <h2 className={s.retryTitle} id="play-retry-title" ref={heading} tabIndex={-1}>
          {reason === 'price' && annual ? annual.price : reason ? t[reason] : t.question}
        </h2>
        {blocked ? null : !reason ? (<>
          <button type="button" className={s.retryChoice} onClick={() => choose('payment')}>{t.payment}</button>
          {annual && <button type="button" className={s.retryChoice} onClick={() => choose('price')}>{t.price}</button>}
          <button type="button" className={s.retryChoice} onClick={() => choose('more')}>{t.more}</button>
        </>) : (<>
          <p className={s.retryDetail}>{reason === 'payment' ? t.alternatives : annual?.terms}</p>
          {reason === 'payment' && <button type="button" className={s.retryChoice} disabled={waiting} onClick={manage}>{t.manage}</button>}
          <button type="button" className={s.retryPrimary} disabled={waiting} onClick={retry}>{reason === 'payment' ? t.retry : annual?.cta}</button>
        </>)}
        <button type="button" className={s.retryClose} data-play-retry-close="" onClick={close}>{reason ? t.close : t.other}</button>
      </section>
    </div>
  );
}
