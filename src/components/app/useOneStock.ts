'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createOneStockSession, currentOneStock, notifyOneStock, onOneStockChange, oneStockProgress, oneStockVersion, publishOneStock, type OneStockSession } from '@/lib/app/oneStock';
import { usePathname } from 'next/navigation';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { redeemReturnActive } from '@/lib/app/redeem';
import { wlUI } from '@/lib/app/watchlistUI';
import { couponGuide } from '@/lib/app/couponGuide';
import { subscribePaymentSheetActivity } from '@/lib/app/paymentSheetActivity';
import { waitForOtherModal } from '@/lib/app/trialOffLifecycle';
import { normalizeTicker } from '@/lib/app/watchlist';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { HARD_GATE_WAIT_MS } from '@/lib/app/hardGate';
import { hardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot, subscribePro } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { isStoreFlowActive, subscribeStoreFlow } from '@/services/revenueCat';
import type { S1Outcome } from '@/lib/app/funnelSchema';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { withinDeadline } from '@/lib/app/requestDeadline';
import type { HardGatePaywall, prepareHardGate } from './HardGatePaywall';

type Prepared = { skip?: S1Outcome; run: HardGateRun; session?: OneStockSession; Sheet?: typeof HardGatePaywall;
  plans?: Awaited<ReturnType<typeof prepareHardGate>>; fallback?: boolean };

export function useOneStockSession() {
  useSyncExternalStore(onOneStockChange, oneStockVersion, () => 0);
  return currentOneStock();
}

export function useOneStockOffer(run: HardGateRun | null, target: boolean, askEnabled = false, askCEnabled = askEnabled,
  mode: 'normal' | 's1' | 'settled' = 'normal') {
  const s1 = mode !== 'normal';
  const foreground = useSyncExternalStore(s1 ? subscribeForeground : noSubscription, s1 ? inForeground : noCompetingSheet, noCompetingSheet);
  const eligible = target && (mode !== 's1' || foreground);
  const [result, setResult] = useState<{ s1: boolean; value: Prepared } | null>(null);
  useOneStockSession();
  useEffect(() => {
    if (!eligible || !run) { setResult(null); return; }
    let alive = true;
    const allowed = () => alive && hardGateRuns.current === run && (!(askEnabled || askCEnabled) || shellPlatform() !== 'web') && !getProSnapshot().isPro && !storeProSignal.active()
      && !proPurchaseState.getSnapshot() && !isStoreFlowActive() && !adPassGranted(adPassDay());
    const excluded = (): Prepared => ({ run, skip: proPurchaseState.getSnapshot() || isStoreFlowActive()
      ? 's1_pending' : adPassGranted(adPassDay()) ? 's1_adpass' : 's1_pro' });
    // ★12/19 안드 신규 관문과 같은 16초 예산(0444ca2dc). 7일 안드 «종목 1개» 대상 33 중 11 이 8초 판정 실패로 빠졌다.
    // hardGate.newGateBudget 과 같은 값(HARD_GATE_WAIT_ANDROID_MS). 대조 시험이 옛 hardGate.ts 를 끼우므로 여기서 직접 고른다.
    const budget = shellPlatform() === 'android' ? 16000 : HARD_GATE_WAIT_MS;
    const check = async (): Promise<Prepared> => {
      const started = performance.now();
      const { prepareHardGate, HardGatePaywall: Sheet } = await import('./HardGatePaywall');
      // S1은 안내 마침 뒤 캐시를 무효화하고 비PRO 응답을 받은 다음 상품·체험 자격을 읽는다.
      const plans = await prepareHardGate(started, s1, null, budget, s1);
      if (!allowed() || plans.decision === 'entitled') return excluded();
      if (plans.decision !== 'gate') {
        const reasons = { off: 's1_noiap', hg_noiap: 's1_noiap', hg_status: 's1_status', hg_nooffer: 's1_nooffer', hg_timeout: 's1_status' } as const;
        return { run, fallback: true, skip: reasons[plans.decision] };
      }
      const session = createOneStockSession(window.localStorage, allowed, notifyOneStock,
        (stage, src) => trackFunnel(stage, { src }), oneStockProgress(run), askEnabled, askCEnabled);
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
      if (!free) { setResult({ s1, value: excluded() }); return; }
      setResult(null);
      void withinDeadline(check, budget).catch((error): Prepared => ({ run, fallback: true, skip: error?.name === 'AbortError' ? 's1_status' : 's1_error' })).then(next => {
        if (!alive || attempt !== revision) return;
        finished = !!next.session || !!next.fallback;
        setResult({ s1, value: next });
      });
    };
    const cleanups = [subscribePro(update), storeProSignal.subscribe(update), proPurchaseState.subscribe(update), subscribeStoreFlow(update)];
    update();
    return () => { alive = false; cleanups.forEach(clean => clean()); };
  }, [eligible, run, askEnabled, askCEnabled, s1]);
  // 스위치가 늦게 도착하면 같은 회차에도 기존 무료 종목 결과가 한 렌더 동안 남아 있다.
  const prepared = eligible && result?.s1 === s1 && result.value.run === run ? result.value : null;
  let skip = prepared?.skip;
  if (s1 && prepared) {
    if (proPurchaseState.getSnapshot() || isStoreFlowActive()) skip = 's1_pending';
    else if (storeProSignal.active() || getProSnapshot().isPro) skip = 's1_pro';
    else if (adPassGranted(adPassDay())) skip = 's1_adpass';
    else if (shellPlatform() === 'web') skip = 's1_noiap';
    else if (!skip && !prepared.plans?.offers.some(p => p.plan !== 'lifetime' && p.trialDays === 7)) skip = 's1_no_trial';
  }
  return { prepared, skip, foreground, replaceTrial: eligible && !prepared?.fallback && !prepared?.session?.failed };
}

export function usePublishedOneStock(session: OneStockSession | null) {
  useLayoutEffect(() => {
    publishOneStock(session);
    return () => { if (currentOneStock() === session) publishOneStock(null); };
  }, [session]);
}

const noCompetingSheet = () => false;
const noSubscription = () => () => {};

function competingSheet() {
  return coveringSheet() || redeemReturnActive();
}

export function subscribeCompetingSheet(update: () => void) {
  const cleanups = [subscribePaymentSheetActivity(update), wlUI.subscribe(update), couponGuide.subscribe(update)];
  return () => cleanups.forEach(clean => clean());
}

// 네이티브 WebView는 문서가 visible인 채 일시정지될 수 있다.
let nativePaused = false;
const inForeground = () => !nativePaused && document.visibilityState === 'visible';

function subscribeForeground(update: () => void) {
  const resume = () => { nativePaused = false; update(); };
  const pause = () => { nativePaused = true; update(); };
  const visibility = () => { if (document.visibilityState === 'visible') resume(); else pause(); };
  document.addEventListener('app:resume', resume);
  document.addEventListener('app:pause', pause);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    document.removeEventListener('app:resume', resume);
    document.removeEventListener('app:pause', pause);
    document.removeEventListener('visibilitychange', visibility);
  };
}

// 탭 버튼이 기록한 목적지에 실제 도착해야 C를 띄운다. 카드·일반 링크의 cmd 이동은 제외한다.
export function useDashboardAsk(session: OneStockSession | null, pathname: string | null) {
  const foreground = useSyncExternalStore(subscribeForeground, inForeground, noCompetingSheet);
  const opportunity = session?.askC;
  const destination = opportunity?.destination;
  const available = opportunity && session?.available;
  const ticker = opportunity && session?.ticker;
  const ask = session?.ask;
  const watching = !!opportunity || ask === 'c';
  const blocked = useSyncExternalStore(watching ? subscribeCompetingSheet : noSubscription,
    watching ? competingSheet : noCompetingSheet, noCompetingSheet);
  useLayoutEffect(() => {
    if (blocked && session?.ask === 'c') session.dismissAsk();
  }, [session, ask, blocked]);
  useLayoutEffect(() => {
    if (!session || !destination || !pathname?.endsWith(destination) || pathname.endsWith('/app-view/cmd')) return;
    if (!available || ticker || blocked || !foreground) return;
    const check = () => {
      if (session.askC?.destination === destination && !session.ticker && !session.openingCard && inForeground() && !competingSheet()) {
        session.requestAsk('c');
      }
    };
    if (document.querySelector('[aria-modal="true"]')) return waitForOtherModal(document, check);
    check();
  }, [session, destination, pathname, available, ticker, blocked, foreground]);
  return blocked;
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
  const pathname = usePathname();
  const afterC = !!session?.askedC;
  const foreground = useSyncExternalStore(subscribeForeground, inForeground, noCompetingSheet);
  const sheet = useSyncExternalStore(afterC ? subscribeCompetingSheet : noSubscription,
    afterC ? coveringSheet : noCompetingSheet, noCompetingSheet);
  const [modalClosed, setModalClosed] = useState(0);
  const covered = session?.ask === 'c' || sheet;
  const cardVisit = useRef<{ session: OneStockSession; ticker: string } | null>(null);
  useLayoutEffect(() => {
    if (session?.takeCardTarget(ticker)) cardVisit.current = { session, ticker };
    if (loadFailed || cardVisit.current?.session !== session || cardVisit.current?.ticker !== ticker) cardVisit.current = null;
  }, [session, ticker, loadFailed]);
  useEffect(() => {
    if (!rendered || !available || covered || !foreground || !pathname?.endsWith('/app-view/cmd')) return;
    if (!inForeground() || (afterC && coveringSheet())) return;
    if (afterC && document.querySelector('[aria-modal="true"]')) {
      // 시트가 닫히는 동안 종목이 바뀔 수 있으므로 최신 상세에서 다시 판정한다.
      return waitForOtherModal(document, () => setModalClosed(count => count + 1));
    }
    if (!session.ticker) session.open(ticker, cardVisit.current ? 'card' : 'self');
    session.noteDetail(ticker);
  }, [session, available, ticker, rendered, covered, afterC, foreground, pathname, modalClosed]);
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
