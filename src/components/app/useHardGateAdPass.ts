'use client';

import { useEffect, useState } from 'react';
import { AD_PASS_CHANGE, adPassDay, adPassGranted, confirmReducedRequirement, nextAdPassMidnight, noteAdPassSwitch, type AdPassOffer, type AdPassRequired } from '@/lib/app/hardGateAdPass';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';

import { trackFunnel } from '@/lib/app/funnelBeacon';

let last: { at: number; result: Promise<0 | AdPassRequired> } | undefined;
function readSwitch() {
  const now = performance.now();
  if (!last || now < last.at || now - last.at >= 10_000) {
    const result = fetchResponseWithDeadline('/api/app/hard-gate-adpass', 2000, { cache: 'no-store' })
      .then(async (r): Promise<0 | AdPassRequired> => {
        if (!r.ok) return 0;
        const data = await r.json();
        if (data?.required === undefined) return data?.on === true ? 1 : 0;
        return [1, 2, 3].includes(data.required) ? data.required : 0;
      }).catch(() => 0 as const);
    last = { at: now, result };
  }
  return last.result;
}

export function useHardGateAdPass(active: boolean) {
  const [access, setAccess] = useState<{ offer: AdPassOffer | null; passed: boolean } | null>(null);
  useEffect(() => {
    if (!active) {
      setAccess(null);
      return;
    }
    let required: 0 | AdPassRequired = 0;
    let alive = true;
    let turn = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      if (required) {
        const today = adPassDay();
        setAccess(prev => prev?.passed && prev.offer?.day !== today ? { offer: null, passed: false } : prev);
      }
      const id = ++turn;
      const count = await readSwitch();
      if (!alive || id !== turn) return;
      clearTimeout(timer);
      const today = adPassDay();
      required = count;
      noteAdPassSwitch(count);
      const offer = count ? { day: today, required: count } : null;
      const src = offer && confirmReducedRequirement(offer);
      if (src) trackFunnel('hg_adpass_ok', { src });
      setAccess({ offer, passed: !!offer && adPassGranted(today) });
      if (offer) timer = setTimeout(check, Math.max(1, nextAdPassMidnight(Date.now()) - Date.now()));
    };
    const changed = () => {
      if (!required) return;
      const today = adPassDay();
      setAccess({ offer: { day: today, required }, passed: adPassGranted(today) });
    };
    void check();
    document.addEventListener('app:resume', check);
    document.addEventListener('visibilitychange', check);
    document.addEventListener(AD_PASS_CHANGE, changed);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('app:resume', check);
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener(AD_PASS_CHANGE, changed);
    };
  }, [active]);
  return { offer: active ? access?.offer ?? null : null, passed: active && access?.passed === true,
    checkingGrant: active && !access && adPassGranted(adPassDay()) };
}
