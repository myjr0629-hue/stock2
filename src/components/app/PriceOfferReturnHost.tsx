'use client';

import dynamic from 'next/dynamic';
import { ReofferPending } from './ReofferPending';
import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { priceOfferState } from '@/lib/app/priceOffer';

const Notice = dynamic(() => import('./TrialRenewalOffNotice').then(m => m.TrialRenewalOffNotice), { ssr: false, loading: ReofferPending });

/** 대시보드 밖에서 복귀한 경우에도 같은 만료 화면을 사용한다. */
export function PriceOfferReturnHost() {
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && priceOfferState()?.startsWith('pending|')) setPending(true);
    };
    check();
    document.addEventListener('visibilitychange', check);
    document.addEventListener('app:resume', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('app:resume', check);
    };
  }, []);
  return pending ? <Notice locale={locale} priceOnly /> : null;
}
