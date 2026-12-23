'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { shareBeacon } from '@/lib/share/share';

export function WhyShareCta({ locale, via, children }: { locale: string; via: string; children: ReactNode }) {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    shareBeacon('open', 'ticker', via);
  }, [via]);
  return <a className="cta" href={'/app?from=share_why&l=' + locale} rel="nofollow"
    onClick={() => shareBeacon('click', 'ticker', via)}>{children}</a>;
}
