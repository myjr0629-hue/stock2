// ============================================================================
// 신규 D+2 푸시(12/20) — 첫 등록 40~72시간 기기에 현지 19시대 한 통. 체험 제안은 3번째 실행(또는 72시간 뒤)에 나오므로
// 두 번째 실행 뒤 돌아오지 않은 신규를 다시 부른다. 스위치 newbie-d2:on(없거나 읽기 실패 = 꺼짐).
// 내용은 D+1 엔진(실적 옵션 예상 변동폭 · 종목 요약 · 장마감 리포트)을 그대로 쓰되 D+1 에 보낸 것과 «종목 또는 종류»가 다르다.
// 서버는 앱 실행 횟수를 모른다(등록 레코드는 lastSeenAt 만) — «3번째 실행 전» 조건은 걸 수 없다.
// ============================================================================
import { inPushBlackout, inQuietHours, localMinutes, sanitizeTickers, devKey } from '@/lib/signals/plan';
import type { SignalDevice } from '@/lib/signals/types';
import { parseRecord, wantsPush, type PushTokenRecord } from './prefs';
import { TRIAL_PUSH_HOURS } from './trialPush';

export const NEWBIE_D2_SWITCH = 'newbie-d2:on';
export const NEWBIE_D2_TYPE = 'newbie_d2';
export const NEWBIE_D2_SENT_KEY = (dev: string) => `push:newbie:d2:sent:${dev}`;
// 앱이 유료·평생 전환을 보고한 기기. 발송 제외 전용이며 권한 판정에 쓰지 않는다.
export const NEWBIE_D2_SKIP_KEY = (dev: string) => `push:newbie:d2:skip:${dev}`;
export const NEWBIE_D2_ATTEMPTS_KEY = (day: string) => `push:newbie:d2:attempts:${day}`;
export const newbieD2StatsKey = (day: string) => `push:stats:newbie-d2:${day}`;
export const NEWBIE_D2_MIN_AGE_H = 40;
export const NEWBIE_D2_MAX_AGE_H = 72;
/** 현지 19시대 — 실적 전날 푸시(earningsEve.evening)와 같은 저녁 창 */
export const NEWBIE_D2_EVENING: readonly [number, number] = [19 * 60, 20 * 60];

/** 내용 종류 — D+1 순위(r1 실적 예상폭 · r2 실적일 확정 · r3 종목 요약 · r4 장마감 리포트)와 같은 말 */
export type NewbieKind = 'earn' | 'confirmed' | 'move' | 'close';
export type NewbieContent = { kind: NewbieKind; ticker: string };
const RANK_KIND: Record<string, NewbieKind> = { r1: 'earn', r2: 'confirmed', r3: 'move', r4: 'close', r5: 'earn' };   // r5 = 다음 실적 한 종목(12/22)

/** D+1 표식 값 — `r{순위}:{종목}`(12/20부터). 그 전 표식은 '1'(내용 모름). */
export const newbieD1Mark = (rank: number, ticker: string | undefined) => `r${rank}:${ticker ?? ''}`;

/** D+1 표식 → 보낸 내용. 표식 없음 = null · 옛 표식('1') = 'unknown' */
export function d1Content(raw: unknown): NewbieContent | 'unknown' | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const m = /^(r[1-5]):([A-Z][A-Z0-9.\-]{0,9})?$/.exec(String(raw));
  return m ? { kind: RANK_KIND[m[1]], ticker: m[2] ?? '' } : 'unknown';
}

/** D+2 가 보낼 수 있는 내용인가 — D+1 과 종목이 다르거나 종류가 달라야 한다 */
export function differsFromD1(next: NewbieContent, d1: NewbieContent | 'unknown' | null, hasTickers: boolean) {
  if (!d1) return true;
  // 옛 표식: 종목이 있는 기기는 D+1 이 종목 알림(r1~r3), 종목이 없는 기기는 장마감 리포트(r4)였다 — 그 밖의 종류만 남는다.
  if (d1 === 'unknown') return hasTickers && next.kind === 'close';
  return next.kind !== d1.kind || next.ticker !== d1.ticker;
}

export type NewbieD2Device = SignalDevice & { closing: boolean };

/** 대상 판정 — D+1 과 같은 권한·설정 규칙(알림 권한 · 내 종목 신호 설정, 종목이 없으면 장마감 설정) + 40~72시간 + 현지 19시대 */
export function newbieD2Device(token: string, raw: unknown, now: number): NewbieD2Device | string {
  const rec = parseRecord<PushTokenRecord>(raw);
  if (!rec || rec.app !== 'signum' || (rec.platform !== 'ios' && rec.platform !== 'android')) return 'unregistered';
  const age = now - Date.parse(rec.firstSeenAt ?? '');
  if (!(age >= NEWBIE_D2_MIN_AGE_H * 3600_000 && age <= NEWBIE_D2_MAX_AGE_H * 3600_000)) return 'age';
  if (rec.notifPerm !== true) return 'no_permission';
  if (!wantsPush(rec, 'signals')) return 'muted';
  const tickers = sanitizeTickers(rec.watchlist?.t);
  // 종목 사본이 있는데 읽을 수 없으면 D+1 과 같이 뺀다.
  if (!tickers?.length && rec.watchlist && (!tickers || rec.watchlist.t.length !== 0)) return 'no_tickers';
  const closing = wantsPush(rec, 'closing');
  if (!tickers?.length && !closing) return 'muted';
  const tz = rec.tz || null;
  if (inQuietHours(tz, now, TRIAL_PUSH_HOURS[1] * 60, TRIAL_PUSH_HOURS[0] * 60)) return 'quiet_hours';
  const mins = localMinutes(tz!, now);
  if (mins == null || mins < NEWBIE_D2_EVENING[0] || mins >= NEWBIE_D2_EVENING[1]) return 'not_evening';
  if (inPushBlackout(now)) return 'blackout';
  const locale = rec.locale === 'ko' || rec.locale === 'ja' ? rec.locale : 'en';
  return { token, dev: devKey(token), platform: rec.platform, locale, tz, tickers: tickers ?? [], closing };
}
