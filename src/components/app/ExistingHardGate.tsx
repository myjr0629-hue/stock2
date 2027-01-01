'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import type { ExistingGateDiagnostic } from '@/lib/app/funnelSchema';
import { isAppInForeground } from '@/lib/native/appActivity';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { isStoreFlowActive } from '@/services/revenueCat';
import { redeemReturnActive } from '@/lib/app/redeem';
import { HARD_GATE_WAIT_MS, gateFreePath, hardGateAllSwitch } from '@/lib/app/hardGate';
import { clearPushTap, gateFocus, pushTapPath, readGateValue, type GateValue } from '@/lib/app/gateValue';
import { myGateTickers } from '@/lib/app/watchlist';
import { withinDeadline } from '@/lib/app/requestDeadline';
import type { HardGatePaywall, prepareHardGate } from './HardGatePaywall';
import { useHardGateAdPass } from './useHardGateAdPass';
import type { useHardGateTier } from './useHardGateTier';

// 스위치가 꺼져 있으면 스토어를 읽지 않는다 — 지난 실행에서 켜져 있던 기기만 스위치 응답 전에 준비를 시작한다.
const ON_SEEN_KEY = 'sig-hg-all-on';
const wasOnLastTime = () => { try { return window.localStorage.getItem(ON_SEEN_KEY) === '1'; } catch { return false; } };
const rememberOn = (on: boolean) => { try { if (on) window.localStorage.setItem(ON_SEEN_KEY, '1'); else window.localStorage.removeItem(ON_SEEN_KEY); } catch { /* 저장 불가 — 다음에도 차례로 */ } };

const paymentBusy = () => proPurchaseState.getSnapshot() || isStoreFlowActive() || redeemReturnActive();
type ReadyEnd = Exclude<ExistingGateDiagnostic, 'hg_same_fg'>;

type Sheet = Awaited<ReturnType<typeof prepareHardGate>> & { Paywall: typeof HardGatePaywall; gateValue: GateValue | null };

export function ExistingHardGate({ locale, documentRoute, onSwitch, tierDecision, children }: {
  locale: string; documentRoute: boolean; onSwitch: (on: boolean) => void; children: ReactNode;
  tierDecision: ReturnType<typeof useHardGateTier>;
}) {
  const webEntitled = tierDecision === 'entitled';
  const [on, setOn] = useState<boolean | null>(null);
  const adPass = useHardGateAdPass(on === true);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [displayed, setDisplayed] = useState(false);
  const phase = useRef<'empty' | 'ready' | 'open'>('empty');
  const checked = useRef(false);
  const finishReady = useCallback((src: ReadyEnd) => {
    if (phase.current !== 'ready') return;
    phase.current = src === 'hg_rd_open' ? 'open' : 'empty';
    trackFunnel('hg_all_diag', { src });
  }, []);
  const shown = useCallback(() => {
    finishReady('hg_rd_open');
    setDisplayed(true);
  }, [finishReady]);
  const close = useCallback((reason: ReadyEnd = 'hg_rd_pro') => {
    finishReady(reason);
    phase.current = 'empty';
    setDisplayed(false);
    setSheet(null);
  }, [finishReady]);
  // 등급·광고 대기 사이에 시작된 결제도 보호한다. 이미 열린 시트의 결제는 유지한다.
  const blocked = !!sheet && !displayed && paymentBusy();
  useEffect(() => { if (blocked) close('hg_rd_busy'); }, [blocked, close]);
  useEffect(() => () => finishReady('hg_rd_unmount'), [finishReady]);
  useEffect(() => () => onSwitch(false), [onSwitch]);

  useEffect(() => {
    if (documentRoute) {
      clearPushTap();
      if (phase.current === 'ready') close('hg_rd_doc');
      return;
    }
    let generation = 0;
    let running = false;
    let leave: (() => void) | undefined;
    const pause = () => {
      checked.current = false;
      leave?.();
      generation++;
      running = false;
      // 열린 결제·코드 화면은 그대로 두고, 아직 안 보인 판정만 복귀 때 다시 확인한다.
      if (phase.current === 'ready') close('hg_rd_leave');
    };
    const check = async () => {
      if (!isAppInForeground()) { pause(); return; }
      if (running) return;
      running = true;
      const turn = ++generation;
      const started = performance.now();
      const wasOpen = phase.current === 'open';
      let counted = false, settled = false;
      // 백그라운드에서 약속이 끝나지 않아도 이탈 시점에 한 번만 센다.
      leave = () => {
        if (!counted || settled) return;
        settled = true;
        const ms = performance.now() - started;
        trackFunnel('hg_all_skip', { src: ms < 1000 ? 'hg_st_leave_lt1' : ms < 3000 ? 'hg_st_leave_1to3' : 'hg_st_leave_3p' });
      };
      const prepare = () => withinDeadline(async () => {
        const { HardGatePaywall: Paywall, prepareHardGate } = await import('./HardGatePaywall');
        if (turn !== generation) return null;
        return { Paywall, ...await prepareHardGate(started, true) };
      }, Math.max(0, HARD_GATE_WAIT_MS - (performance.now() - started)));
      let asked: string | null = null;
      const readValue = () => {
        if (wasOpen) return null;
        asked = gateFocus();
        return readGateValue(locale, false, myGateTickers(), undefined, true, asked);
      };
      const early = !adPass.passed && !webEntitled && wasOnLastTime() ? { ready: prepare(), value: readValue() } : null;
      early?.ready.catch(() => {});
      try {
        const enabled = await hardGateAllSwitch();
        if (turn !== generation) return;
        rememberOn(enabled);
        setOn(enabled);
        onSwitch(enabled);
        if (!enabled) { close('hg_rd_off'); return; }

        if (adPass.passed) { close('hg_rd_ad'); return; }

        // 이미 떠 있는 시트의 권한 재확인은 새 노출 시도로 세지 않는다.
        if (!wasOpen) {
          trackFunnel('hg_all_check', { src: 'hard_gate_all' });
          if (checked.current) trackFunnel('hg_all_diag', { src: 'hg_same_fg' });
          checked.current = true;
          counted = true;
        }
        if (webEntitled) {
          close();
          if (!wasOpen) trackFunnel('hg_all_skip', { src: 'hg_entitled' });
          settled = true;
          return;
        }
        const value = early ? early.value : readValue();
        const result = await (early?.ready ?? prepare());
        if (turn !== generation || !result) return;
        if (result.decision === 'gate') {
          if (!wasOpen || phase.current === 'open') {
            // 카드를 부탁한 뒤에 알림 탭이 들어왔으면 그 종목으로 한 번만 다시 읽는다. 실패하면 먼저 읽은 카드
            const late = gateFocus();
            const gateValue = (!wasOpen && late && late !== asked ? await readValue() : null) ?? await value;
            if (turn === generation) {
              // 성적표 알림을 탭해 그 화면으로 넘어가는 중 — 결제 화면이 번쩍 떴다 사라지지 않게 한다
              if (!wasOpen && gateFreePath(pushTapPath())) {
                if (counted) trackFunnel('hg_all_skip', { src: 'hg_st_restart' });
                settled = true;
                return;
              }
              if (counted && phase.current === 'open') {
                trackFunnel('hg_all_skip', { src: 'hg_st_held' });
                settled = true;
                return;
              }
              if (counted && paymentBusy()) {
                close('hg_rd_busy');
                trackFunnel('hg_all_skip', { src: 'hg_entitled' });
                settled = true;
                return;
              }
              setSheet(current => ({ ...result, gateValue: wasOpen && current ? current.gateValue : gateValue }));
              if (counted) {
                finishReady('hg_rd_replaced');
                phase.current = 'ready';
                trackFunnel('hg_all_skip', { src: 'hg_ready' });
                settled = true;
              }
            }
          }
        } else {
          // 이 시트가 연 스토어 창에서 돌아온 경우 진행 중인 구매·코드 흐름을 유지한다.
          if (!result.pending || phase.current === 'ready') {
            close(result.pending ? 'hg_rd_busy' : result.decision === 'entitled' ? 'hg_rd_pro' : 'hg_rd_recheck');
          }
          if (!wasOpen) trackFunnel('hg_all_skip', { src: result.decision === 'entitled' ? 'hg_entitled' :
            result.decision === 'off' ? 'hg_noiap' : result.decision });
          settled = true;
        }
      } catch (error) {
        if (turn !== generation) return;
        close('hg_rd_recheck');
        if (counted) trackFunnel('hg_all_skip', { src:
          error instanceof Error && error.name === 'AbortError' ? 'hg_timeout' : 'hg_error' });
        settled = true;
      } finally {
        if (counted && !settled) trackFunnel('hg_all_skip', { src: turn === generation ? 'hg_st_late' : 'hg_st_restart' });
        if (turn === generation) { running = false; leave = undefined; }
      }
    };
    void check();
    document.addEventListener('visibilitychange', check);
    document.addEventListener('app:resume', check);
    document.addEventListener('app:pause', pause);
    return () => {
      document.removeEventListener('app:pause', pause);
      generation++;
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('app:resume', check);
    };
  }, [documentRoute, locale, onSwitch, close, finishReady, webEntitled, adPass.passed]);

  if (on === false) return children;
  if (blocked || adPass.checkingGrant || adPass.passed || !sheet || tierDecision !== 'revenuecat') return null;
  return <div hidden={documentRoute} data-hard-gate={documentRoute ? undefined : 'existing'}>
    <sheet.Paywall gateAsk onGateShown={shown} gateValue={sheet.gateValue} adPassOffer={adPass.offer} visible={!documentRoute} src="hard_gate_all" locale={locale} offers={sheet.offers} annualOn={sheet.annualOn} onDone={close} />
  </div>;
}
