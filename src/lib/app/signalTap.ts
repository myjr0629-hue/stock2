/**
 * «내 종목 이상 신호» 푸시 탭 — 목적지·계측 출처 검증 (순수 함수, 2026-10-13). app-view/layout.tsx 가 쓴다.
 * 서버가 준 값을 그대로 믿지 않는다: 모양이 정확히 맞을 때만 쓴다.
 */
import { reportDate, reportPushPath } from './reportLink';
import { NEWBIE_D2_SRCS, NEWBIE_RANK_SRCS, isFunnelSrc, type FunnelSrc } from '@/lib/app/funnelSchema';

/**
 * 서버가 싣는 탭 목적지 — 닫힌 목록 두 가지뿐:
 *   · lib/signals/copy.tapPathOf 의 /app-view/flow?t=NVDA&from=sig (그 종목의 Flow 화면)
 *   · lib/signals/earningsResult.resultPath 의 /app-view/earnings (실적 결과 알림 → 앱 실적 화면, 2026-11-04)
 *   · lib/signals/earningsFlash.flashPath 의 /app-view/cmd?t=NVDA (실적 발표 직후 알림 → 그 종목 Command, 실적 캘린더 행과 같은 경로, 2026-11-14)
 */
export function signalTapPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw === '/app-view/earnings') return raw;
  if (/^\/app-view\/cmd\?t=[A-Z][A-Z0-9.\-]{0,9}$/.test(raw)) return raw;
  return /^\/app-view\/flow\?t=[A-Z][A-Z0-9.\-]{0,9}&from=sig$/.test(raw) ? raw : null;
}

/** 푸시 데이터의 계측 출처 — 닫힌 목록의 push_sig_* 일 때만. 아니면 null(계측 생략) */
export function signalFunnelSrc(raw: unknown): FunnelSrc | null {
  return typeof raw === 'string' && raw.startsWith('push_sig_') && isFunnelSrc(raw) ? raw : null;
}

export function newbieTap(data: Record<string, string> | undefined, locale: string) {
  // ★12/20 신규 D+2(lib/push/runNewbieD2) — 출처가 닫힌 목록일 때만 · 장마감 리포트는 D+1 순위 4와 같은 목적지
  if (data?.type === 'newbie_d2') {
    const src = NEWBIE_D2_SRCS.find(s => s === data.src);
    if (!src) return null;
    if (src === 'push_newbie_d2_close') {
      const date = reportDate(data.date);
      return date ? { src, target: reportPushPath('closing', locale, date)!, report: true, d2: true } : null;
    }
    const path = signalTapPath(data.path);
    return path ? { src, target: `/${locale}${path}`, report: false, d2: true } : null;
  }
  if (data?.type !== 'newbie_d1') return null;
  const src = NEWBIE_RANK_SRCS.find(s => s === data.src);
  if (data.src && !src) return null;
  if (src === 'push_newbie_d1_d1r4') {
    const date = reportDate(data.date);
    return date ? { src, target: reportPushPath('closing', locale, date)!, report: true } : null;
  }
  const path = signalTapPath(data.path);
  return path ? { src: src ?? 'push_newbie_d1' as const, target: `/${locale}${path}`, report: false } : null;
}

// 이미 열린 Flow는 같은 URL로 다시 이동해도 마운트되지 않는다.
const FLOW_PUSH_EVENT = 'app:flow-push';
export function notifyOpenFlow(target: string) {
  const url = new URL(target, window.location.href);
  if (url.pathname !== window.location.pathname || !url.pathname.endsWith('/app-view/flow')) return;
  const ticker = url.searchParams.get('t');
  if (ticker) window.dispatchEvent(new CustomEvent(FLOW_PUSH_EVENT, { detail: ticker }));
}

export function listenForFlowPush(select: (ticker: string) => void) {
  const listener = (event: Event) => select((event as CustomEvent<string>).detail);
  window.addEventListener(FLOW_PUSH_EVENT, listener);
  return () => window.removeEventListener(FLOW_PUSH_EVENT, listener);
}
