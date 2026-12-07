'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createOneStockSession, currentOneStock, notifyOneStock, onOneStockChange, oneStockProgress, oneStockVersion, publishOneStock, type OneStockSession } from '@/lib/app/oneStock';
import { normalizeTicker } from '@/lib/app/watchlist';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { hardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot, subscribePro } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { isStoreFlowActive, subscribeStoreFlow } from '@/services/revenueCat';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { withinDeadline } from '@/lib/app/requestDeadline';
import type { HardGatePaywall, prepareHardGate } from './HardGatePaywall';

type Prepared = { run: HardGateRun; session?: OneStockSession; Sheet?: typeof HardGatePaywall;
  plans?: Awaited<ReturnType<typeof prepareHardGate>>; fallback?: boolean };

export function useOneStockSession() {
  useSyncExternalStore(onOneStockChange, oneStockVersion, () => 0);
  return currentOneStock();
}

export function useOneStockOffer(run: HardGateRun | null, eligible: boolean, askEnabled = false) {
  const [result, setResult] = useState<Prepared | null>(null);
  useOneStockSession();
  useEffect(() => {
    if (!eligible || !run) { setResult(null); return; }
    let alive = true;
    const allowed = () => alive && hardGateRuns.current === run && (!askEnabled || shellPlatform() !== 'web') && !getProSnapshot().isPro && !storeProSignal.active()
      && !proPurchaseState.getSnapshot() && !isStoreFlowActive() && !adPassGranted(adPassDay());
    const check = async (): Promise<Prepared> => {
      const started = performance.now();
      const { prepareHardGate, HardGatePaywall: Sheet } = await import('./HardGatePaywall');
      const plans = await prepareHardGate(started);
      if (!allowed() || plans.decision === 'entitled') return { run };
      if (plans.decision !== 'gate') return { run, fallback: true };
      const session = createOneStockSession(window.localStorage, allowed, notifyOneStock,
        (stage, src) => trackFunnel(stage, { src }), oneStockProgress(run), askEnabled);
      return { run, session, plans, Sheet };
    };
    let lastAllowed: boolean | undefined;
    let revision = 0;
    let finished = false;
    const update = () => {
      const free = allowed();
      if (free === lastAllowed) return;
      lastAllowed = free;
      const attempt = ++revision;
      notifyOneStock();
      if (finished) return;
      if (!free) { setResult({ run }); return; }
      setResult(null);
      void withinDeadline(check, HARD_GATE_WAIT_MS).catch((): Prepared => ({ run, fallback: true })).then(next => {
        if (!alive || attempt !== revision) return;
        finished = !!next.session || !!next.fallback;
        setResult(next);
      });
    };
    const cleanups = [subscribePro(update), storeProSignal.subscribe(update), proPurchaseState.subscribe(update), subscribeStoreFlow(update)];
    update();
    return () => { alive = false; cleanups.forEach(clean => clean()); };
  }, [eligible, run, askEnabled]);
  const prepared = eligible && result?.run === run ? result : null;
  return { prepared, replaceTrial: eligible && !prepared?.fallback && !prepared?.session?.failed };
}

export function usePublishedOneStock(session: OneStockSession | null) {
  useLayoutEffect(() => {
    publishOneStock(session);
    return () => { if (currentOneStock() === session) publishOneStock(null); };
  }, [session]);
}

export function useOneStockCommandBlocked(ticker: string) {
  const session = useOneStockSession();
  const target = normalizeTicker(ticker);
  const other = !!(target && session?.available && session.ticker && session.ticker !== target);
  useLayoutEffect(() => { if (other) session?.lock(ticker); }, [session, other, ticker]);
  return other || !!session?.gated;
}

export function useOneStockCommand(ticker: string, rendered: boolean, loadFailed = false) {
  const session = useOneStockSession();
  const available = session?.available;
  const cardVisit = useRef<{ session: OneStockSession; ticker: string } | null>(null);
  useLayoutEffect(() => {
    if (session?.takeCardTarget(ticker)) cardVisit.current = { session, ticker };
    if (loadFailed || cardVisit.current?.session !== session || cardVisit.current?.ticker !== ticker) cardVisit.current = null;
  }, [session, ticker, loadFailed]);
  useEffect(() => {
    if (!rendered || !available || session.ticker) return;
    const openVisible = () => {
      if (document.visibilityState === 'visible') session.open(ticker, cardVisit.current ? 'card' : 'self');
    };
    openVisible();
    document.addEventListener('visibilitychange', openVisible);
    return () => document.removeEventListener('visibilitychange', openVisible);
  }, [session, available, ticker, rendered]);
  const reading = !!available && session?.ticker === ticker;
  useEffect(() => {
    if (!reading || !rendered || !session?.askEnabled || session.ask) return;
    const main = document.querySelector<HTMLElement>('.app-main');
    if (!main) return;
    let since: number | null = document.visibilityState === 'visible' ? performance.now() : null;
    const pause = () => { since = null; };
    const resume = () => { if (since === null) since = performance.now(); };
    const visibility = () => { if (document.visibilityState === 'visible') resume(); else pause(); };
    const scroll = () => {
      if (since !== null && performance.now() - since >= 20_000 && main.scrollHeight > main.clientHeight &&
          main.scrollTop + main.clientHeight >= main.scrollHeight - 1) session.requestAsk('a');
    };
    main.addEventListener('scroll', scroll, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('app:pause', pause);
    document.addEventListener('app:resume', resume);
    return () => {
      main.removeEventListener('scroll', scroll);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('app:resume', resume);
    };
  }, [reading, rendered, session, session?.ask, ticker]);
  return reading;
}
