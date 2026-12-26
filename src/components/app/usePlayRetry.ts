import { useLayoutEffect, useRef, useState } from 'react';
import { isMorePlayRetrySource, isPlayRetrySource, type FunnelSrc, type PlayCancelReason, type PlayRetryStage } from '@/lib/app/funnelSchema';
import { foregroundSyncState, subscribeForegroundSync } from '@/lib/app/foregroundProSync';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { hardGateRuns } from '@/lib/app/hardGateDelay';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { askedPlayRuns, clearPlayReturn, expectPlayReturn, observePlayResume, playAnnualTrial, playDiscountId, playWeekId, readPlayRetrySwitch } from '@/lib/app/playRetry';
import { couponGuide } from '@/lib/app/couponGuide';
import { notePlayRetryDay } from '@/lib/app/gateAsk';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { readTrialCustomerInfo, TRIAL_START_BEFORE_READ_MS } from '@/lib/app/trialStartWatchlist';
import { isAppInForeground } from '@/lib/native/appActivity';
import { getProOffers, isProFromCustomerInfo, isStoreFlowActive, type ExpiredOffer, type PlanOffer, type PurchaseOutcome } from '@/services/revenueCat';
import type { RetryReason } from './PlayRetrySheet';

// 기존 설치는 신규 회차가 없으므로 같은 WebView 문서를 재마운트 간 공유한다.
const currentRun = () => hardGateRuns.current ?? (typeof document === 'undefined' ? hardGateRuns : document);
const sharedPro = () => getProSnapshot().isPro || storeProSignal.active();
type Prompt = { run: object; src: FunnelSrc; reason?: RetryReason; blocked?: boolean; week?: string } &
  ({ original: PlanOffer; discount?: never } | { discount: string; original?: never });

function record(stage: PlayRetryStage, src: FunnelSrc, reason?: PlayCancelReason) {
  void import('@/lib/app/funnel').then(m => m.trackFunnel(stage, { src, reason })).catch(() => {});
}

export function usePlayRetry(src: FunnelSrc, offers: PlanOffer[], enabled: boolean, busy: boolean, discount: ExpiredOffer | null,
  selected: PlanOffer | null, onTop: () => boolean) {
  const requiresWeek = src === 'hard_gate_all' || isMorePlayRetrySource(src);
  const eligible = enabled && isPlayRetrySource(src) && shellPlatform() === 'android';
  const run = currentRun();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const current = useRef<Prompt | null>(null);
  const switchedOn = useRef(false);
  const generation = useRef(0);
  const checking = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [sync, setSync] = useState(foregroundSyncState);
  const annual = prompt && !prompt.discount ? playAnnualTrial(offers) : undefined;
  const discountId = playDiscountId(discount);
  const shown = useRef<object | null>(null);
  const latest = useRef({ selected, offers, onTop });
  useLayoutEffect(() => { latest.current = { selected, offers, onTop }; });
  const changed = requiresWeek && prompt && prompt.week !== playWeekId(prompt.reason === 'price' ? annual : selected);
  const invalid = !eligible || !prompt || prompt.run !== run || prompt.src !== src || sharedPro() ||
    changed || (requiresWeek && sync === 'failed') || (prompt.reason === 'price' && !annual);
  const blocked = sync === 'failed' || !!prompt?.blocked || (!!prompt?.discount && prompt.discount !== discountId);

  // React가 다음 화면을 그리기 전 연속 탭과 이미 폐기한 시트의 콜백도 차단한다.
  function update(next: Prompt | null) {
    current.current = next;
    setPrompt(next);
    if (!next) clearPlayReturn(offers);
  }
  useLayoutEffect(() => () => { clearPlayReturn(offers); }, [offers]);
  useLayoutEffect(() => {
    if (!prompt) return;
    const check = () => {
      setSync(foregroundSyncState());
      if (sharedPro() && current.current === prompt) update(null);
    };
    const stopSync = subscribeForegroundSync(check);
    const stopPro = storeProSignal.subscribe(check);
    check();
    return () => { stopSync(); stopPro(); };
  }, [prompt]);
  useLayoutEffect(() => {
    if (!prompt) return;
    if (invalid) update(null);
    else if (blocked && !prompt.blocked) update({ ...prompt, blocked: true });
  }, [prompt, invalid, blocked]);

  useLayoutEffect(() => {
    if (prompt && !invalid && !busy && shown.current !== run) {
      shown.current = run;
      notePlayRetryDay();
      record('retry_show', src);
    }
  }, [prompt, invalid, busy, run, src]);

  useLayoutEffect(() => {
    if (!eligible) return;
    const refresh = () => {
      const id = ++generation.current;
      switchedOn.current = false;
      setRefreshing(!!current.current);
      void readPlayRetrySwitch(src).then(on => {
        if (id !== generation.current || run !== currentRun()) return;
        switchedOn.current = on;
        setRefreshing(false);
        if (!on && current.current) update(null);
      });
    };
    const stop = observePlayResume(document, expired => {
      if (expired || run !== currentRun()) {
        update(null);
        // 관문 자체의 30분 초과 기준과 별개로 정확히 30분에도 질문은 만료한다.
        if (expired && run === currentRun()) {
          askedPlayRuns.delete(run);
          shown.current = null;
        }
      }
      if (run === currentRun() && (current.current || expired)) refresh();
    });
    if (!askedPlayRuns.has(run) || current.current) refresh();
    return () => {
      ++generation.current;
      switchedOn.current = false;
      stop();
    };
  }, [eligible, run, src]);

  const weekReady = () => latest.current.onTop() && !couponGuide.getSnapshot() &&
    foregroundSyncState() === 'idle' && isAppInForeground();
  const available = () => eligible && switchedOn.current && run === currentRun() && !sharedPro() &&
    !proPurchaseState.getSnapshot() && !isStoreFlowActive();
  function ask(original: PlanOffer | string | null) {
    if (!original || askedPlayRuns.has(run) || !available()) return false;
    if (typeof original === 'string' ? original !== discountId : !original.pkg?.product?.identifier) return false;
    const week = requiresWeek && typeof original !== 'string' ? playWeekId(original) : null;
    if (requiresWeek && (!week || week !== playWeekId(latest.current.selected) || !weekReady())) return false;
    if (requiresWeek) setSync('idle');
    askedPlayRuns.add(run);
    expectPlayReturn(offers);
    update(typeof original === 'string' ? { discount: original, run, src } : { original, run, src, week: week ?? undefined });
    return true;
  }
  function dismiss() {
    if (!prompt || prompt !== current.current) return;
    if (!prompt.reason && available()) record('play_cancel_reason', src, 'other');
    update(null);
  }
  function choose(reason: PlayCancelReason) {
    if (!prompt || prompt !== current.current || prompt.reason || busy || blocked || !available()) return false;
    if (reason === 'other') { dismiss(); return false; }
    if (reason === 'price' && !annual) { update(null); return false; }
    record('play_cancel_reason', src, reason);
    if (reason === 'more') { update(null); return true; }
    update({ ...prompt, reason, week: requiresWeek && reason === 'price' ? playWeekId(annual) ?? undefined : prompt.week });
    return false;
  }
  async function manage() {
    if (prompt?.reason !== 'payment' || prompt !== current.current || blocked || checking.current || busy || !available()) return;
    try {
      const { openExternalUrl } = await import('@/lib/native/capacitorBridge');
      if (prompt !== current.current || !available()) return;
      expectPlayReturn(offers, true);
      const opened = await openExternalUrl('https://play.google.com/store/paymentmethods');
      if (opened === 'failed') clearPlayReturn(offers);
    } catch { clearPlayReturn(offers); }
  }
  async function take() {
    if (!prompt?.reason || prompt !== current.current || blocked || checking.current || busy) return;
    if (sharedPro()) { update(null); return; }
    if (!available() || foregroundSyncState() !== 'idle') return;
    const { reason } = prompt;
    const target = reason === 'price' ? annual : prompt.original;
    if (!target && !prompt.discount) { update(null); return; }
    checking.current = true;
    setWaiting(true);
    const id = generation.current;
    const askedAt = Date.now();
    const [on, before, freshOffers] = await Promise.all([readPlayRetrySwitch(src),
      withinDeadline(readTrialCustomerInfo, TRIAL_START_BEFORE_READ_MS).catch(() => null),
      requiresWeek ? withinDeadline(getProOffers, 4000).catch(() => []) : null]);
    checking.current = false;
    setWaiting(false);
    if (prompt !== current.current || id !== generation.current) return;
    const active = before?.info?.entitlements?.active;
    if (!on || !before || before.platform !== 'android' || !active || typeof active !== 'object' || Array.isArray(active) ||
        sharedPro() || run !== currentRun()) {
      update(null);
      return;
    }
    if (isProFromCustomerInfo(before.info)) {
      storeProSignal.mark(askedAt);
      update(null);
      return;
    }
    const freshTarget = freshOffers?.find(p => p.plan === target?.plan);
    if (requiresWeek && (!prompt.week || prompt.week !== playWeekId(freshTarget))) {
      update(null);
      return;
    }
    const valid = () => {
      if (id !== generation.current || !available()) return false;
      if (!requiresWeek) return foregroundSyncState() === 'idle' && isAppInForeground();
      const visible = reason === 'price' ? playAnnualTrial(latest.current.offers) : latest.current.selected;
      return weekReady() && prompt.week === playWeekId(visible);
    };
    if (!valid()) return;
    function reject() {
      if (prompt && current.current === prompt) update({ ...prompt, blocked: true });
    }
    function start(fresh?: ExpiredOffer) {
      if (!prompt || prompt !== current.current || !valid() || (prompt.discount && prompt.discount !== playDiscountId(fresh))) return false;
      update(null);
      record('retry_cta', src, reason);
      return true;
    }
    // 체험 판정도 방금 확인한 구매 전 응답을 쓴다. 구매 후에는 새로 읽는다.
    let first = true;
    const read = async () => {
      if (!first) return readTrialCustomerInfo();
      first = false;
      return before;
    };
    return { target: freshTarget ?? target ?? null, reason, discount: prompt.discount, valid, start, reject, read };
  }
  function result(reason: RetryReason, res: PurchaseOutcome) {
    if (res.ok) record('retry_ok', src, reason);
    else if (res.cancelled) record('retry_cancel', src, reason);
  }
  return { prompt: !invalid && !busy ? prompt : null, annual, ask, choose, dismiss, manage, take, result,
    blocked, waiting: waiting || refreshing || sync === 'pending' };
}
