'use client';

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTier } from '@/contexts/TierContext';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { hardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
import { validStockCard, type OneStockSession } from '@/lib/app/oneStock';
import { ONE_STOCK_AUTO_OPEN_KEY, autoOpenCardReady, launchStatus, noteOneStockDestination, subscribeLaunch, type AutoOpenCard } from '@/lib/app/oneStockAutoOpen';
import { redeemReturnActive } from '@/lib/app/redeem';
import { isAppInForeground } from '@/lib/native/appActivity';
import { fullScreenAds } from '@/services/fullScreenAdSession';

const isDashboard = (path: string | null) => /\/app-view\/dash\/?$/.test(path ?? '');
// ★12/10 os_ao_* = 조용히 끝나던 경로의 진단(시도 시작·스위치 꺼짐/읽기 실패·스위치 응답 전 1.5초 경과)
type Outcome = 'os_autoopen' | 'os_auto_route' | 'os_auto_used' | 'os_auto_blocked' | 'os_auto_timeout' | 'os_auto_nocard' | 'os_auto_storage' | 'os_ao_off' | 'os_ao_wait';
type Attempt = { run: HardGateRun; path: string; route: string | null; until: number; moved: boolean };
type Candidate = AutoOpenCard & { session: OneStockSession };

function plainDashboard() {
  const loc = window.location;
  if (!loc || !isDashboard(loc.pathname) || loc.search || loc.hash) return false;
  try { return !window.sessionStorage.getItem('signumhq.pendingDeepLink'); } catch { return false; }
}

export function useOneStockAutoOpen(run: HardGateRun | null, eligible: boolean, pathname: string | null,
  afterOnboarding: boolean, blocked: boolean, session: OneStockSession | null) {
  const { confirmedFree, loading } = useTier();
  const launch = useSyncExternalStore(subscribeLaunch, launchStatus, () => 'pending');
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const firstPath = useRef(true);
  const started = useRef(false);
  const finish = useCallback((src?: Outcome) => {
    setAttempt(null);
    setCandidate(null);
    if (src) trackFunnel('onestock_why', { src });
  }, []);

  useLayoutEffect(() => {
    if (!pathname) return;
    if ((firstPath.current && !plainDashboard()) || pathname.endsWith('/app-view/cmd')) noteOneStockDestination();
    firstPath.current = false;
    if (attempt && pathname !== attempt.route) attempt.moved = true;
  }, [pathname, attempt]);

  // 사용자의 입력은 Next 경로 커밋보다 먼저 온다. 시작 탭의 캡처 단계는 이미 끝났다.
  useLayoutEffect(() => {
    if (!attempt) return;
    const moved = () => { attempt.moved = true; };
    const input = ['pointerdown', 'click', 'keydown'];
    input.forEach(event => document.addEventListener(event, moved, true));
    window.addEventListener('popstate', moved);
    window.addEventListener('hashchange', moved);
    const timer = setTimeout(() => finish(enabled ? 'os_auto_timeout' : 'os_ao_wait'),
      Math.max(0, attempt.until - performance.now()));
    return () => {
      clearTimeout(timer);
      input.forEach(event => document.removeEventListener(event, moved, true));
      window.removeEventListener('popstate', moved);
      window.removeEventListener('hashchange', moved);
    };
  }, [attempt, enabled, finish]);

  useLayoutEffect(() => {
    if (!attempt || !eligible || attempt.run !== run) return;
    const controller = new AbortController();
    void fetch('/api/app/one-stock-autoopen', { cache: 'no-store', signal: controller.signal })
      .then(async response => response.ok && (await response.json()).autoOpen === true)
      .catch(() => false).then(on => {
        if (controller.signal.aborted) return;
        if (on) setEnabled(true);
        else finish('os_ao_off');
      });
    return () => controller.abort();
  }, [attempt, eligible, run, finish]);

  useLayoutEffect(() => {
    if (!session || !attempt) return;
    autoOpenCardReady.set(session, offer => setCandidate(offer ? { session, ...offer } : null));
    return () => { autoOpenCardReady.delete(session); };
  }, [attempt, session]);

  useLayoutEffect(() => {
    if (!enabled || !afterOnboarding || !attempt || !eligible || attempt.run !== run || run !== hardGateRuns.current) return;
    const destination = launchStatus();
    if (performance.now() >= attempt.until) return finish('os_auto_timeout');
    if (attempt.moved || window.location.pathname !== attempt.path || !plainDashboard() ||
        !isDashboard(pathname) || destination === 'directed') return finish('os_auto_route');
    if (session?.ticker || session?.openingCard) return finish('os_auto_used');
    if (blocked || (session && !session.available)) return finish('os_auto_blocked');
    if (loading || !confirmedFree || destination !== 'plain' || !session || candidate?.session !== session) return;
    if (coveringSheet() || redeemReturnActive() || fullScreenAds.isBusy() || document.querySelector('[aria-modal="true"]') ||
        !isAppInForeground()) return finish('os_auto_blocked');
    if (!validStockCard(candidate.card)) return finish('os_auto_nocard');
    try {
      const store = window.localStorage;
      if (store.getItem(ONE_STOCK_AUTO_OPEN_KEY) !== null) return finish('os_auto_used');
      store.setItem(ONE_STOCK_AUTO_OPEN_KEY, '1');
      if (store.getItem(ONE_STOCK_AUTO_OPEN_KEY) !== '1') return finish('os_auto_storage');
    } catch { return finish('os_auto_storage'); }
    finish('os_autoopen');
    candidate.open(candidate.card.ticker);
  }, [attempt, enabled, eligible, run, afterOnboarding, launch, pathname, loading, confirmedFree, blocked, session, candidate, finish]);

  return () => {
    if (!started.current && run?.count === 1) {
      started.current = true;
      setAttempt({ run, path: window.location?.pathname ?? '', route: pathname, until: performance.now() + 1500, moved: false });
      if (eligible) trackFunnel('onestock_why', { src: 'os_ao_try' });
    }
  };
}
