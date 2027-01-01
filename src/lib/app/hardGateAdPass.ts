import { etDay } from './funnelSchema';

export type HardGateSource = 'hard_gate' | 'hard_gate_all' | 'hard_gate_onestock';
export function isHardGateSource(src: unknown): src is HardGateSource {
  return src === 'hard_gate' || src === 'hard_gate_all' || src === 'hard_gate_onestock';
}
export type AdPassRequired = 1 | 2 | 3;
export type AdPassOffer = { day: string; required: AdPassRequired };

export function adPassRequirement(value: unknown): 0 | AdPassRequired {
  if (value == null || value === 0 || value === '0') return 0;
  if (value === 1 || value === '1') return 1;
  if (value === 3 || value === '3') return 3;
  return 2;
}

const prefix = 'signumhq.app.hardGate.adPass.';
const adPassFields = ['granted', 'progress', 'firstView', 'repeatView', 'cancel', 'days'] as const;
type AdPassField = typeof adPassFields[number];
export const AD_PASS_PERSIST_KEYS = adPassFields.map(field => prefix + field);
export const AD_PASS_CHANGE = 'signum:hg-adpass';

// 버튼은 «오늘 하루 이용»이라고 약속한다 — 하루는 기기 시간대의 날짜다. 앞 글자는 예전 동부 날짜 값과 섞이지 않게 한다.
export function adPassDay() {
  const now = new Date(Date.now());
  return `L${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// 바꾸기 전에 받은 값(접두사 없는 동부 날짜)은 그때 규칙대로 동부 자정까지만 인정한다.
function onDay(value: unknown, day: string) {
  return value === day || (typeof value === 'string' && value === etDay(new Date(Date.now())));
}

function read(key: AdPassField) {
  try { return window.localStorage.getItem(prefix + key); } catch { return null; }
}

function write(key: AdPassField, value: string) {
  try {
    window.localStorage.setItem(prefix + key, value);
    return read(key) === value;
  } catch { return false; }
}

export function adPassGranted(day: string) { return onDay(read('granted'), day); }

/** 지난 어느 날 광고를 보고 하루 이용을 받은 적이 있고 오늘은 아직인 사람 — 관문 카드가 «체험하면 광고 없이 7일»을 말해 줄 대상 */
export function adPassUsedBefore(day: string = adPassDay()) {
  return /^L?\d{4}-\d{2}-\d{2}$/.test(read('granted') ?? '') && !adPassGranted(day);
}

export function recordGateView(day: string) {
  return write(onDay(read('firstView'), day) ? 'repeatView' : 'firstView', day);
}

export function recordGateCancel() {
  if (write('cancel', adPassDay()) && typeof document !== 'undefined') document.dispatchEvent(new Event(AD_PASS_CHANGE));
}

// 광고 하루 이용은 7일 안에 3일까지 — 매일 광고로만 쓰면 체험을 시작할 까닭이 없어진다(1/1: 12/21~31 iOS 하루 이용 7·체험 단추 0).
export const AD_PASS_WEEK_MAX = 3;
const dayNumber = (day: string) => {
  const m = /^L?(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000 : NaN;
};
/** 오늘을 뺀 지난 6일 안에 하루 이용을 받은 날들. 세기 시작하기 전에 받은 마지막 하루도 포함한다 */
function recentPassDays(day: string): string[] {
  let days: unknown[] = [];
  try { const saved = JSON.parse(read('days') ?? '[]'); if (Array.isArray(saved)) days = saved; } catch { /* 손상된 기록은 0부터 */ }
  const today = dayNumber(day);
  const kept = new Map<number, string>();
  for (const d of [...days, read('granted')]) {
    if (typeof d !== 'string') continue;
    const n = dayNumber(d);
    if (n < today && today - n < 7) kept.set(n, d);
  }
  return [...kept.values()];
}
const adPassAsked = (day: string) => !adPassGranted(day) && (onDay(read('cancel'), day) || onDay(read('repeatView'), day));
export function canOfferAdPass(day: string) { return adPassAsked(day) && recentPassDays(day).length < AD_PASS_WEEK_MAX; }
/** 하루 이용 단추가 나올 차례인데 이번 주 몫을 다 써서 숨긴 때(계측용) */
export function adPassCapped(day: string) { return adPassAsked(day) && !canOfferAdPass(day); }

function partialProgress(day: string) {
  try {
    const saved = JSON.parse(read('progress') ?? 'null');
    if (onDay(saved?.day, day) && (saved.completed === 1 || saved.completed === 2) &&
        isHardGateSource(saved.src)) {
      return { completed: saved.completed as number, src: saved.src as HardGateSource };
    }
  } catch { /* 손상된 진행은 0부터 */ }
  return null;
}

export function completedAdPassAds(day: string) { return partialProgress(day)?.completed ?? 0; }

function saveGrant(day: string) {
  const days = [...recentPassDays(day), day];
  if (!write('granted', day)) return false;
  write('days', JSON.stringify(days));
  document.dispatchEvent(new Event(AD_PASS_CHANGE));
  return true;
}

// 설정 편수가 내려간 경우 이미 완료한 편으로 확정한다. 마지막 보상의 출처를 유지한다.
export function confirmReducedRequirement(offer: AdPassOffer) {
  if (offer.day !== adPassDay() || adPassGranted(offer.day)) return null;
  const progress = partialProgress(offer.day);
  return progress && progress.completed >= offer.required && saveGrant(offer.day) ? progress.src : null;
}

export function recordAdPassReward({ day, required }: AdPassOffer, src: HardGateSource) {
  if (day !== adPassDay() || adPassGranted(day)) return 'failed';
  const completed = completedAdPassAds(day) + 1;
  if (completed >= required) return saveGrant(day) ? 'granted' : 'failed';
  if (!write('progress', JSON.stringify({ day, completed, src }))) return 'failed';
  document.dispatchEvent(new Event(AD_PASS_CHANGE));
  return 'progress';
}

// 이용권이 끝나는 때 — 기기 시간대의 다음 날 0시.
export function nextAdPassMidnight(now: number) {
  return new Date(now).setHours(24, 0, 0, 0);
}

// ★12/3 관문 광고 하루 이용 스위치의 마지막 판독값(동기) — 쿠폰 안내 시트가 관문 결제 취소 뒤
//   «아래 페이월의 하루 이용 버튼으로 돌려보낼지»(켜짐) «같은 시트에서 재시도하게 둘지»(꺼짐) 고를 때 쓴다.
let adPassSwitchSeen = false;
export function noteAdPassSwitch(required: number): void { adPassSwitchSeen = required > 0; }
export function adPassSwitchOn(): boolean { return adPassSwitchSeen; }
