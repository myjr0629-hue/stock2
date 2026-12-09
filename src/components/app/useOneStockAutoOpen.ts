'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { validStockCard, type OneStockSession } from '@/lib/app/oneStock';
import { ONE_STOCK_AUTO_OPEN_KEY, autoOpenCardReady, hasOneStockDestination, noteOneStockDestination } from '@/lib/app/oneStockAutoOpen';
import { hardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
import { paymentSheetPending } from '@/lib/app/paymentSheetActivity';
import { isAppInForeground } from '@/lib/native/appActivity';

const isDashboard = (path: string) => /\/app-view\/dash\/?$/.test(path);
type Outcome = 'os_autoopen' | 'os_auto_route' | 'os_auto_used' | 'os_auto_blocked' | 'os_auto_timeout' | 'os_auto_nocard' | 'os_auto_storage';

function onPlainDashboard() {
  if (!window.location) return false;
  const { pathname, search, hash } = window.location;
  return isDashboard(pathname) && !search && !hash && !hasOneStockDestination();
}

export function useOneStockAutoOpen(run: HardGateRun | null, enabled: boolean, pathname: string | null,
  afterOnboarding: boolean, blocked: boolean, session: OneStockSession | null) {
  const pending = useRef<{ run: HardGateRun; until: number } | null>(null);
  const [expiredRun, setExpiredRun] = useState<HardGateRun | null>(null);
  const firstPath = useRef(true);
  useLayoutEffect(() => {
    if (!pathname) return;
    // 첫 진입 목적지와 준비 전 열람도 기억한다. 온보딩 중 약관을 읽고 돌아오는 것은 허용한다.
    if ((firstPath.current && !onPlainDashboard()) || pathname.endsWith('/app-view/cmd')) noteOneStockDestination();
    firstPath.current = false;
  }, [pathname]);

  useLayoutEffect(() => {
    const attempt = pending.current;
    if (!enabled || !afterOnboarding || !attempt || attempt.run !== run) return;
    const { until } = attempt;
    function finish(src: Outcome) {
      pending.current = null;
      if (src === 'os_auto_timeout') setExpiredRun(run);
      trackFunnel('onestock_why', { src });
    }
    function canOpen() {
      if (pending.current !== attempt || hardGateRuns.current !== run) return false;
      if (!onPlainDashboard() || !isDashboard(pathname ?? '')) finish('os_auto_route');
      else if (session?.ticker || session?.openingCard) finish('os_auto_used');
      else if (blocked || (session && (!session.available || session.ask)) || paymentSheetPending() || !isAppInForeground()) finish('os_auto_blocked');
      else if (performance.now() >= until) finish('os_auto_timeout');
      else return true;
      return false;
    }
    if (!canOpen()) return;
    const timer = setTimeout(() => {
      if (pending.current === attempt) finish('os_auto_timeout');
    }, until - performance.now());
    if (session) autoOpenCardReady.set(session, (card, open) => {
      if (!canOpen()) return;
      if (!validStockCard(card)) return finish('os_auto_nocard');
      try {
        const store = window.localStorage;
        if (store.getItem(ONE_STOCK_AUTO_OPEN_KEY) !== null) return finish('os_auto_used');
        store.setItem(ONE_STOCK_AUTO_OPEN_KEY, '1');
        if (store.getItem(ONE_STOCK_AUTO_OPEN_KEY) !== '1') return finish('os_auto_storage');
      } catch { return finish('os_auto_storage'); }
      open(card.ticker);
      finish('os_autoopen');
    });
    return () => {
      clearTimeout(timer);
      if (session) autoOpenCardReady.delete(session);
    };
  }, [enabled, run, afterOnboarding, blocked, session, pathname]);

  const onFinish = () => {
    if (run?.count === 1 && !pending.current) pending.current = { run, until: performance.now() + 1500 };
  };
  return { onFinish, timedOut: enabled && !!run && expiredRun === run };
}
