'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { HARD_GATE_WAIT_MS, hardGateAllSwitch } from '@/lib/app/hardGate';
import { readGateValue, type GateValue } from '@/lib/app/gateValue';
import { myGateTickers } from '@/lib/app/watchlist';
import { withinDeadline } from '@/lib/app/requestDeadline';
import type { HardGatePaywall, prepareHardGate } from './HardGatePaywall';
import { useHardGateAdPass } from './useHardGateAdPass';
import type { useHardGateTier } from './useHardGateTier';

// 스위치가 꺼져 있으면 스토어를 읽지 않는다 — 지난 실행에서 켜져 있던 기기만 스위치 응답 전에 준비를 시작한다.
const ON_SEEN_KEY = 'sig-hg-all-on';
const wasOnLastTime = () => { try { return window.localStorage.getItem(ON_SEEN_KEY) === '1'; } catch { return false; } };
const rememberOn = (on: boolean) => { try { if (on) window.localStorage.setItem(ON_SEEN_KEY, '1'); else window.localStorage.removeItem(ON_SEEN_KEY); } catch { /* 저장 불가 — 다음에도 차례로 */ } };

type Sheet = Awaited<ReturnType<typeof prepareHardGate>> & { Paywall: typeof HardGatePaywall; gateValue: GateValue | null };

export function ExistingHardGate({ locale, documentRoute, onSwitch, tierDecision, children }: {
  locale: string; documentRoute: boolean; onSwitch: (on: boolean) => void; children: ReactNode;
  tierDecision: ReturnType<typeof useHardGateTier>;
}) {
  const webEntitled = tierDecision === 'entitled';
  const [on, setOn] = useState<boolean | null>(null);
  const adPass = useHardGateAdPass(on === true);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opened = useRef(false);
  const close = useCallback(() => { opened.current = false; setSheet(null); }, []);
  useLayoutEffect(() => {
    if (sheet && tierDecision === 'revenuecat' && !documentRoute) opened.current = true;
  }, [sheet, tierDecision, documentRoute]);
  useEffect(() => () => onSwitch(false), [onSwitch]);

  useEffect(() => {
    if (documentRoute) return;
    let generation = 0;
    let running = false;
    let leftAt = 0;
    let restarted = false;   // 등급·광고 이용 판정이 바뀌어 이 판정이 새로 시작됨(사람이 떠난 것이 아니다)
    const check = async () => {
      if (document.visibilityState !== 'visible') {
        if (running) leftAt = performance.now();
        generation++;
        running = false;
        return;
      }
      if (running) return;
      running = true;
      const turn = ++generation;
      const started = performance.now();
      const wasOpen = opened.current;
      // ★12/20 판정 시작 − 열림 − 이유 «기타» iOS 190/30일 원인 계측: 센 판정은 결론(시트 준비·이유) 하나를 반드시 남긴다.
      let counted = false, settled = false;
      // ★12/22 비PRO 판정의 iOS 62%·안드 41%가 화면까지 못 갔다(21일) — 준비 중 앱을 떠남. 서로 기다릴 이유가 없는 읽기는
      //   스위치와 «동시에» 시작한다. 결과는 스위치·자격을 확인한 뒤에만 쓴다(누구에게 띄우는지는 그대로).
      const prepare = () => withinDeadline(async () => {
        const { HardGatePaywall: Paywall, prepareHardGate } = await import('./HardGatePaywall');
        if (turn !== generation) return null;
        return { Paywall, ...await prepareHardGate(started, true) };
      }, Math.max(0, HARD_GATE_WAIT_MS - (performance.now() - started)));
      const readValue = () => wasOpen ? null : readGateValue(locale, false, myGateTickers(), undefined, true);
      const early = !adPass.passed && !webEntitled && wasOnLastTime() ? { ready: prepare(), value: readValue() } : null;
      early?.ready.catch(() => {});
      try {
        const enabled = await hardGateAllSwitch();
        if (turn !== generation) return;
        rememberOn(enabled);
        setOn(enabled);
        onSwitch(enabled);
        if (!enabled) { close(); return; }

        if (adPass.passed) { close(); return; }

        // 이미 떠 있는 시트의 권한 재확인은 새 노출 시도로 세지 않는다.
        if (!wasOpen) { trackFunnel('hg_all_check', { src: 'hard_gate_all' }); counted = true; }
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
          if (!wasOpen || opened.current) {
            const gateValue = await value;
            if (turn === generation) {
              setSheet(current => ({ ...result, gateValue: wasOpen && current ? current.gateValue : gateValue }));
              // 시트 준비 — 열림(open)과의 차이 = 광고 이용 확인 중·등급 대기로 화면에 못 나간 수
              if (counted) { trackFunnel('hg_all_skip', { src: 'hg_ready' }); settled = true; }
            }
          }
        } else {
          // 이 시트가 연 스토어 창에서 돌아온 경우 진행 중인 구매·코드 흐름을 유지한다.
          if (!result.pending) close();
          if (!wasOpen) trackFunnel('hg_all_skip', { src: result.decision === 'entitled' ? 'hg_entitled' :
            result.decision === 'off' ? 'hg_noiap' : result.decision });
          settled = true;
        }
      } catch (error) {
        if (turn !== generation) return;
        close();
        if (!wasOpen) trackFunnel('hg_all_skip', { src:
          error instanceof Error && error.name === 'AbortError' ? 'hg_timeout' : 'hg_error' });
        settled = true;
      } finally {
        // 판정 중 앱이 뒤로 갔거나 새 판정이 시작돼 결론 없이 끝남 · 마감 안에 준비 못 함(result null)
        if (counted && !settled) {
          const ms = leftAt - started;   // 결론은 앱이 돌아온 뒤에야 날 수 있어 떠난 시각으로 잰다
          trackFunnel('hg_all_skip', { src: restarted ? 'hg_st_restart' : turn === generation ? 'hg_st_late'
            : ms < 1000 ? 'hg_st_leave_lt1' : ms < 3000 ? 'hg_st_leave_1to3' : 'hg_st_leave_3p' });
        }
        if (turn === generation) running = false;
      }
    };
    void check();
    document.addEventListener('visibilitychange', check);
    document.addEventListener('app:resume', check);
    return () => {
      restarted = true;
      generation++;
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('app:resume', check);
    };
  }, [documentRoute, locale, onSwitch, close, webEntitled, adPass.passed]);

  if (on === false) return children;
  if (adPass.checkingGrant || adPass.passed || !sheet || tierDecision !== 'revenuecat') return null;
  return <div hidden={documentRoute} data-hard-gate={documentRoute ? undefined : 'existing'}>
    <sheet.Paywall gateValue={sheet.gateValue} adPassOffer={adPass.offer} visible={!documentRoute} src="hard_gate_all" locale={locale} offers={sheet.offers} annualOn={sheet.annualOn} onDone={close} />
  </div>;
}
