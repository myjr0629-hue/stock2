import { TICKER_RE } from '@/lib/signals/types';
import { stockReleasePending, type StockRelease } from './watchlistInsights';

export const FOLLOW_KEY = 'signumhq.app.followEarning.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type FollowNumbers = { expected: string; actual: string };
export type Follow = { ticker: string; originalDate: string; date: string; shown: FollowNumbers | null };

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
  let f: Follow | null;
  try { f = JSON.parse(raw); } catch { return null; }
  return f && typeof f.ticker === 'string' && TICKER_RE.test(f.ticker)
    && isFollowDate(f.originalDate) && isFollowDate(f.date) && (f.shown === null || isFollowNumbers(f.shown)) ? f : null;
}

function write(store: Store, f: Follow) {
  const bytes = JSON.stringify(f);
  store.setItem(FOLLOW_KEY, bytes);
  return store.getItem(FOLLOW_KEY) === bytes;
}

export function saveFollow(store: Store, ticker: string, release: StockRelease, now: number) {
  if (readFollow(store) || !TICKER_RE.test(ticker) || !isFollowDate(release.date) || !stockReleasePending(release, now)) return false;
  return write(store, { ticker, date: release.date, originalDate: release.date, shown: null });
}

// 요청 중 다른 화면에서 이미 표시했으면 이전 응답이 그 표식을 되돌리지 않는다.
export function updateFollow(store: Store, previous: Follow, date: string, shown: FollowNumbers | null) {
  const current = readFollow(store);
  if (!current || current.shown || current.ticker !== previous.ticker || current.originalDate !== previous.originalDate
    || current.date !== previous.date || !isFollowDate(date) || (shown !== null && !isFollowNumbers(shown))) return false;
  return (current.date === date && !shown) || write(store, { ...current, date, shown });
}

export const followCopy = {
  ko: { save: '이번 발표 결과 알림 받기', saved: '발표 저장됨', title: '저장한 발표 결과', expected: '예상', actual: '실제' },
  en: { save: 'Notify me of this earnings result', saved: 'Earnings saved', title: 'Saved earnings result', expected: 'Implied', actual: 'Actual' },
  ja: { save: '今回の決算結果を受け取る', saved: '決算を保存済み', title: '保存した決算結果', expected: '予想', actual: '実際' },
};

export function followHref(locale: string, f: Follow) {
  return `/${locale}/app-view/cmd?t=${encodeURIComponent(f.ticker)}&earning=${f.date}`;
}
