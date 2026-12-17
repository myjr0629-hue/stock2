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
type Attempt = { run: HardGateRun; path: string; route: string | null; until: number; moved: boolean; asked?: boolean; ended?: boolean };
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
  const [s1Stock, setS1Stock] = useState<OneStockSession | null>(null);
  const firstPath = useRef(true);
  const started = useRef(false);
  const current = useRef<Attempt | null>(null);
  // 시도 하나에 종료 기록은 한 번만(타이머와 스위치 응답이 같은 틱에 겹쳐도) — 검토 12100947
  const finish = useCallback((src?: Outcome) => {
    const ending = current.current;
    current.current = null;
    setAttempt(null);
    setCandidate(null);
    if (!ending || ending.ended) return;
    ending.ended = true;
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
    // 스위치를 묻기 시작한 시도(=대상 확정)만 «응답 전 1.5초»로 센다
    const timer = setTimeout(() => finish(enabled ? 'os_auto_timeout' : attempt.asked ? 'os_ao_wait' : undefined),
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
    if (!attempt.asked) { attempt.asked = true; trackFunnel('onestock_why', { src: 'os_ao_try' }); }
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

  // S1 닫기는 사용자 요청이다. 기존 자동 열기의 스위치·시간·사용 표식과 무관하게
  // 닫은 뒤 연결된 무료 카드의 첫 응답만 사용한다. 다른 곳으로 이동하면 취소한다.
  const openS1Stock = (target?: OneStockSession) => {
    finish();
    if (target?.available && !target.ticker && !target.openingCard && isDashboard(pathname) && plainDashboard()) {
      setS1Stock(target);
    }
  };
  useLayoutEffect(() => {
    if (!s1Stock) return;
    const cancel = () => setS1Stock(null);
    if (session !== s1Stock || blocked || loading || !confirmedFree || !isDashboard(pathname) || launch === 'directed') {
      cancel();
      return;
    }
    autoOpenCardReady.set(session, offer => {
      if (!offer) return;
      cancel();
      if (!session.available || session.ticker || session.openingCard || !validStockCard(offer.card)) return;
      if (!plainDashboard() || launchStatus() === 'directed' || !isAppInForeground() || coveringSheet() ||
          redeemReturnActive() || fullScreenAds.isBusy() || document.querySelector('[aria-modal="true"]')) return;
      offer.open(offer.card.ticker);
    });
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    document.addEventListener('app:pause', cancel);
    return () => {
      autoOpenCardReady.delete(session);
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
      document.removeEventListener('app:pause', cancel);
    };
  }, [s1Stock, session, blocked, loading, confirmedFree, pathname, launch]);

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

  const start = () => {
    if (!started.current && run?.count === 1) {
      started.current = true;
      const next: Attempt = { run, path: window.location?.pathname ?? '', route: pathname, until: performance.now() + 1500, moved: false };
      current.current = next;
      setAttempt(next);
    }
  };
  return { start, openS1Stock, pending: !!attempt && attempt.run === run && eligible };
}
