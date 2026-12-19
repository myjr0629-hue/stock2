import type { FunnelSrc, FunnelStage } from './funnelSchema';
import { isHardGateSource } from './hardGateAdPass';
import { signalTapPath } from './signalTap';

export const EARN_TYPE = 'earnings_eve';
export const EARN_SRC = 'push_earn';

export function earnTapPath(data: Record<string, string> | undefined, locale: string) {
  if (data?.type !== EARN_TYPE || data.src !== EARN_SRC || !data.t || !signalTapPath(data.path)
    || data.path !== `/app-view/cmd?t=${data.t}`) return null;
  return `/${locale === 'ko' || locale === 'ja' ? locale : 'en'}${data.path}`;
}

export function earnGate(src: string, stage: string) {
  return isHardGateSource(src)
    && (stage === 'open' || stage === 'hg_trial_start');
}

// 같은 앱 실행에서 첫 관문과 그 관문의 실제 체험 시작만 연결한다.
export function earnAttribution() {
  let until = 0;
  let gate: FunnelSrc | undefined;
  return {
    tap(now: number) { until = now + 30 * 60_000; gate = undefined; },
    clear() { until = 0; },
    take(src: FunnelSrc, stage: FunnelStage, now: number) {
      if (now >= until || !earnGate(src, stage)) return false;
      if (stage === 'open' && !gate) { gate = src; return true; }
      if (stage === 'hg_trial_start' && gate === src) { until = 0; return true; }
      return false;
    },
  };
}
export const earnSession = earnAttribution();
// ★12/20 신규 D+2 푸시 탭 → 같은 실행의 첫 관문 열림·체험 시작(같은 규칙 · 출처 push_newbie_d2)
export const NEWBIE_D2_SRC = 'push_newbie_d2';
export const newbieD2Session = earnAttribution();
