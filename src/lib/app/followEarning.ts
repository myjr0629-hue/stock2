import { TICKER_RE } from '@/lib/signals/types';

export const FOLLOW_KEY = 'signumhq.app.followEarning.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type FollowNumbers = { expected: string; actual: string };
export type Follow = { ticker: string; originalDate: string; date: string; shown: true | null; claim?: { owner: string; until: number } };

export function isFollowDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function isFollowNumbers(value: unknown): value is FollowNumbers {
  if (!value || typeof value !== 'object') return false;
  const n = value as Partial<FollowNumbers>;
  return typeof n.expected === 'string' && /^±\d+\.\d{1,4}%$/.test(n.expected)
    && typeof n.actual === 'string' && /^[+−]\d+\.\d{1,4}%$/.test(n.actual);
}

export function readFollow(store: Store): Follow | null {
  const raw = store.getItem(FOLLOW_KEY);
  if (!raw) return null;
  let f;
  try { f = JSON.parse(raw); } catch { return null; }
  if (!f || typeof f.ticker !== 'string' || !TICKER_RE.test(f.ticker) || !isFollowDate(f.originalDate) || !isFollowDate(f.date)) return null;
  // 이전 버전의 수치는 노출 완료 여부로만 읽는다.
  const shown = f.shown === true || isFollowNumbers(f.shown);
  if (!shown && f.shown !== null) return null;
  const claim = f.claim;
  return { ticker: f.ticker, originalDate: f.originalDate, date: f.date, shown: shown || null,
    ...(!shown && typeof claim?.owner === 'string' && Number.isFinite(claim.until) ? { claim } : {}) };
}

function write(store: Store, f: Follow) {
  const bytes = JSON.stringify(f);
  store.setItem(FOLLOW_KEY, bytes);
  return store.getItem(FOLLOW_KEY) === bytes;
}

export function saveFollow(store: Store, ticker: string, date: string) {
  if (readFollow(store) || !TICKER_RE.test(ticker) || !isFollowDate(date)) return false;
  return write(store, { ticker, date, originalDate: date, shown: null });
}

function pendingFollow(store: Store, previous: Follow) {
  const current = readFollow(store);
  return current && !current.shown && current.ticker === previous.ticker &&
    current.originalDate === previous.originalDate && current.date === previous.date ? current : null;
}

export function updateFollowDate(store: Store, previous: Follow, date: string) {
  const current = pendingFollow(store, previous);
  if (!current || !isFollowDate(date) || (current.claim && current.claim.until > Date.now())) return false;
  return current.date === date || write(store, { ...current, date, claim: undefined });
}

// 웹뷰가 갑자기 종료되어도 미노출 권한은 만료된다. 고유 소유자를 쓴 뒤 되읽어야 표시할 수 있다.
export function claimFollow(store: Store, saved: Follow, owner: string) {
  const current = pendingFollow(store, saved);
  if (!current || (current.claim && current.claim.owner !== owner && current.claim.until > Date.now())) return false;
  return write(store, { ...current, claim: { owner, until: Date.now() + 15_000 } });
}

export function finishFollow(store: Store, saved: Follow, owner: string, shown: boolean) {
  const current = pendingFollow(store, saved);
  if (current?.claim?.owner !== owner) return false;
  return write(store, { ...current, claim: undefined, shown: shown || null });
}

export const followCopy = {
  ko: { save: '이번 발표 결과 알림 받기', saved: '발표 저장됨', title: '저장한 발표 결과', expected: '예상', actual: '실제' },
  en: { save: 'Notify me of this earnings result', saved: 'Earnings saved', title: 'Saved earnings result', expected: 'Implied', actual: 'Actual' },
  ja: { save: '今回の決算結果を受け取る', saved: '決算を保存済み', title: '保存した決算結果', expected: '予想', actual: '実際' },
};

export function followHref(locale: string, f: Follow) {
  return `/${locale}/app-view/cmd?t=${encodeURIComponent(f.ticker)}&earning=${f.date}`;
}
