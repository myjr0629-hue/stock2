import { TICKER_RE } from '@/lib/signals/types';
import { APP_SESSION_REVIEW } from './reviewMoments';

export const FOLLOW_KEY = 'signumhq.app.followEarning.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type Follow = { ticker: string; date: string; done: boolean; firstRun: number | null; renders: number };

export function isFollowDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function readFollow(store: Store): Follow | null {
  const raw = store.getItem(FOLLOW_KEY);
  if (!raw) return null;
  let f;
  try { f = JSON.parse(raw); } catch { return null; }
  if (!f || typeof f.ticker !== 'string' || !TICKER_RE.test(f.ticker) || !isFollowDate(f.date)) return null;
  // 이전 버전은 소진을 true 또는 수치 객체로 저장했다. 새 카드로 다시 열지 않는다.
  const done = f.done === true || f.shown != null;
  return { ticker: f.ticker, date: f.date, done, firstRun: f.firstRun ?? null, renders: f.renders ?? 0 };
}

function write(store: Store, f: Follow) {
  const bytes = JSON.stringify(f);
  store.setItem(FOLLOW_KEY, bytes);
  return store.getItem(FOLLOW_KEY) === bytes;
}

export function saveFollow(store: Store, ticker: string, date: string) {
  if (readFollow(store) || !TICKER_RE.test(ticker) || !isFollowDate(date)) return false;
  return write(store, { ticker, date, done: false, firstRun: null, renders: 0 });
}

const sessionKey = FOLLOW_KEY + '.rendered';
const eventId = (saved: Follow) => saved.ticker + '|' + saved.date;

export function canRenderCard(store: Store, session: Store, saved: Follow) {
  if (saved.done) return false;
  const run = Number(store.getItem(APP_SESSION_REVIEW.storageKey));
  if (!Number.isSafeInteger(run) || run < 1) return false;
  if (saved.firstRun !== null && run - saved.firstRun >= 3) return false;
  // 설정에서 누적 실행 횟수를 초기화해도 실제 렌더한 세 실행의 상한은 남는다.
  return saved.renders < 3 || session.getItem(sessionKey) === eventId(saved);
}

export function markCardRendered(store: Store, session: Store, saved: Follow) {
  const current = readFollow(store);
  if (!current || eventId(current) !== eventId(saved) || !canRenderCard(store, session, current)) return false;
  const id = eventId(current);
  if (session.getItem(sessionKey) === id) return false;
  const firstRun = current.firstRun ?? Number(store.getItem(APP_SESSION_REVIEW.storageKey));
  if (!write(store, { ...current, firstRun, renders: current.renders + 1 })) return false;
  session.setItem(sessionKey, id);
  return true;
}

export function dismissFollow(store: Store, saved: Follow) {
  const current = readFollow(store);
  return !!current && !current.done && eventId(current) === eventId(saved) && write(store, { ...current, done: true });
}

export const followCopy = {
  ko: { save: '이번 발표 결과 알림 받기', saved: '발표 저장됨', title: '저장한 발표 결과가 나왔습니다', body: '실적 · 예상과 실제를 확인하세요', close: '닫기' },
  en: { save: 'Notify me of this earnings result', saved: 'Earnings saved', title: 'Your saved earnings result is out', body: 'earnings · See expected vs actual', close: 'Close' },
  ja: { save: '今回の決算結果を受け取る', saved: '決算を保存済み', title: '保存した決算の結果が出ました', body: '決算 · 予想と実際を確認', close: '閉じる' },
};
