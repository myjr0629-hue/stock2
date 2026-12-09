'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { reminderEnabled, subscribeReminder } from '@/lib/app/trialReminderConfig';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { checkPushPerm } from '@/lib/native/pushPerm';
import { readStoredPushPrefs } from '@/lib/push/prefs';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import type { FunnelSrc } from '@/lib/app/funnelSchema';
import type { TrialSaveLocale } from '@/lib/app/trialSaveDate';
import s from './ProPaywall.module.css';

const copy = {
  ko: '끝나기 2일 전에 알림으로 미리 알려드려요',
  en: "We'll remind you 2 days before your trial ends",
  ja: '終了の2日前に通知でお知らせします',
};

export function TrialReminderLine({ eligible, locale, src }: { eligible: boolean; locale: TrialSaveLocale; src: FunnelSrc }) {
  const on = useSyncExternalStore(subscribeReminder, reminderEnabled, () => false);
  const [granted, setGranted] = useState(false);
  const line = useRef<HTMLParagraphElement>(null);
  const counted = useRef(false);
  useEffect(() => {
    setGranted(false);
    if (!eligible || !on || shellPlatform() === 'web') return;
    let generation = 0;
    const check = () => {
      const turn = ++generation;
      setGranted(false);
      if (document.visibilityState !== 'visible' || readStoredPushPrefs()?.enabled === false) return;
      void checkPushPerm().then(p => { if (turn === generation) setGranted(p === 'granted'); });
    };
    check();
    document.addEventListener('visibilitychange', check);
    document.addEventListener('app:resume', check);
    return () => {
      generation++;
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('app:resume', check);
    };
  }, [eligible, on]);

  const shown = eligible && on && granted;
  useEffect(() => {
    if (!shown || !line.current || counted.current) return;
    const record = () => {
      if (counted.current || document.visibilityState !== 'visible') return;
      counted.current = true;
      trackFunnel('open', { src, remind_line: 1 });
    };
    if (typeof IntersectionObserver === 'undefined') { record(); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { record(); observer.disconnect(); }
    });
    observer.observe(line.current);
    return () => observer.disconnect();
  }, [shown, src]);
  return shown ? <p ref={line} className={s.fine}>{copy[locale]}</p> : null;
}
