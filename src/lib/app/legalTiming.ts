import type { AndroidLegalStage, LegalTimeBucket } from './funnelSchema';

// WebView 재마운트·언어 이동·새로고침은 같은 실행이다. 저장소 접근이 막히면 현재 문서 안에서 보존한다.
const fallback = new Map<string, string>();

function read(key: string): string | null {
  try { return window.sessionStorage.getItem(key) ?? fallback.get(key) ?? null; }
  catch { return fallback.get(key) ?? null; }
}

export function legalTimeBucket(ms: number): LegalTimeBucket {
  if (ms < 3000) return 'lt3';
  if (ms < 10000) return '3to10';
  if (ms < 30000) return '10to30';
  return 'gt30';
}

/** false면 중복, null이면 시간 없는 정상 이벤트. 시각은 기기 안에서만 쓰고 비콘엔 구간만 싣는다. */
export function claimLegalTiming(stage: AndroidLegalStage): LegalTimeBucket | null | false {
  const prefix = 'signumhq.app.onb.androidLegal.';
  const key = prefix + stage;
  if (read(key) !== null) return false;
  const now = performance.timeOrigin + performance.now();
  const value = stage === 'onb_show' ? String(now) : '1';
  fallback.set(key, value);
  try { window.sessionStorage.setItem(key, value); } catch { /* 현재 문서에서만 보존 */ }
  if (stage === 'onb_show') return null;
  const shown = read(prefix + 'onb_show');
  if (shown === null) return null;
  const elapsed = now - Number(shown);
  return Number.isFinite(elapsed) && elapsed >= 0 ? legalTimeBucket(elapsed) : null;
}
