'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { readTrialReminder } from '@/lib/app/trialReminderConfig';
import { hasRegisteredPushToken, subscribePushRegistration } from '@/lib/app/signalSync';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { checkPushPerm } from '@/lib/native/pushPerm';
import { readStoredPushPrefs } from '@/lib/push/prefs';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import type { FunnelSrc } from '@/lib/app/funnelSchema';
import type { TrialSaveLocale } from '@/lib/app/trialSaveDate';

const copy = {
  ko: '끝나기 2일 전에 알려드려요',
  en: "We'll remind you 2 days before it ends",
  ja: '終了2日前にお知らせします',
};

export function TrialReminderLine({ eligible, locale, src, counted }: { eligible: boolean; locale: TrialSaveLocale; src: FunnelSrc; counted: { current: boolean } }) {
  const registered = useSyncExternalStore(subscribePushRegistration, hasRegisteredPushToken, () => false);
  const [granted, setGranted] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setGranted(false);
    if (!eligible || shellPlatform() === 'web') return;
    let generation = 0;
    const check = () => {
      const turn = ++generation;
      setGranted(false);
      if (document.visibilityState !== 'visible') return;
      void readTrialReminder().then(async on => {
        if (!on || turn !== generation || readStoredPushPrefs()?.enabled === false) return;
        const permission = await checkPushPerm();
        if (turn === generation) setGranted(permission === 'granted');
      });
    };
    check();
    document.addEventListener('visibilitychange', check);
    document.addEventListener('app:resume', check);
    return () => {
      generation++;
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('app:resume', check);
    };
  }, [eligible]);

  const shown = eligible && registered && granted;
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
  }, [shown, src, counted]);
  return shown ? <span ref={line}> · {copy[locale]}</span> : null;
}
