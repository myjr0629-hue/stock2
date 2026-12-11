import { CONFIRMED_EARNINGS } from '@/lib/earningsConfirmed';
import { daysBetweenYmd } from '@/lib/marketCalendar';
import { nextTradingDate, reactionFinalAt, reactionSessions, type ReportHour } from '@/lib/earnings/earningsActuals';
import { TICKER_RE } from '@/lib/signals/types';
import { APP_SESSION_REVIEW } from './reviewMoments';

export const FOLLOW_KEY = 'signumhq.app.followEarning.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type Follow = { ticker: string; date: string; hour?: ReportHour; previousDate?: string; done: boolean; firstRun: number | null; renders: number };

export function isFollowDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function findFollowNotice(ticker: string, date: string) {
  const notices = CONFIRMED_EARNINGS.filter(row => row.ticker === ticker);
  return notices.find(row => row.date === date)
    ?? notices.find(row => Math.abs(daysBetweenYmd(date, row.date) ?? Infinity) <= 10);
}

// 푸시의 RESULT_MAX_AGE_MS와 같은 경계. 기기 번들에는 서버 발송 모듈(node:crypto)을 넣지 않는다.
const RESULT_VALID_MS = 4 * 24 * 3600_000;
function resultExpired(saved: Follow, now: number) {
  // 앱에 새 공지가 들어온 경우 변경일의 기한으로 검사한다. GET이 이미 교체한 옛 공지는 다시 따르지 않는다.
  const notice = findFollowNotice(saved.ticker, saved.date);
  const event = notice && notice.date !== saved.date && notice.date !== saved.previousDate ? notice : saved;
  const hour = event.hour || (notice?.date === event.date && notice.hour) || 'amc';
  const react = reactionSessions(event.date, hour)?.react ?? nextTradingDate(event.date);
  const finalAt = reactionFinalAt(react);
  return finalAt === null || now - finalAt > RESULT_VALID_MS;
}

export function readFollow(store: Store): Follow | null {
  const raw = store.getItem(FOLLOW_KEY);
  if (!raw) return null;
  let f;
  try { f = JSON.parse(raw); } catch { return null; }
  if (!f || typeof f.ticker !== 'string' || !TICKER_RE.test(f.ticker) || !isFollowDate(f.date)) return null;
  // 이전 버전은 소진을 true 또는 수치 객체로 저장했다. 새 카드로 다시 열지 않는다.
  const done = f.done === true || f.shown != null;
  return { ticker: f.ticker, date: f.date, hour: f.hour === 'bmo' || f.hour === 'amc' ? f.hour : undefined,
    previousDate: isFollowDate(f.previousDate) ? f.previousDate : undefined, done, firstRun: f.firstRun ?? null, renders: f.renders ?? 0 };
}

function write(store: Store, f: Follow) {
  const bytes = JSON.stringify(f);
  store.setItem(FOLLOW_KEY, bytes);
  return store.getItem(FOLLOW_KEY) === bytes;
}

export function saveFollow(store: Store, ticker: string, date: string, hour: ReportHour) {
  if ((hour !== 'bmo' && hour !== 'amc') || readFollow(store) || !TICKER_RE.test(ticker) || !isFollowDate(date)) return false;
  return write(store, { ticker, date, hour, done: false, firstRun: null, renders: 0 });
}

const sessionKey = FOLLOW_KEY + '.rendered';
const eventId = (saved: Follow) => saved.ticker + '|' + saved.date;

export function updateFollowNotice(store: Store, session: Store, saved: Follow, date: string, hour: ReportHour | '') {
  const current = readFollow(store);
  if (!current || current.done || eventId(current) !== eventId(saved)
      || !isFollowDate(date) || Math.abs(daysBetweenYmd(current.date, date) ?? Infinity) > 10) return null;
  if (current.date === date && current.hour === (hour || undefined)) return current;
  const updated = { ...current, date, hour: hour || undefined, previousDate: current.date === date ? current.previousDate : current.date };
  if (!write(store, updated)) return null;
  if (current.date !== date && session.getItem(sessionKey) === eventId(current)) session.setItem(sessionKey, eventId(updated));
  return updated;
}

export function canRenderCard(store: Store, session: Store, saved: Follow, now = Date.now()) {
  if (saved.done || resultExpired(saved, now)) return false;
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
  ko: { save: '이번 발표 결과 알림 받기', saved: '발표 저장됨', title: '저장한 발표 결과가 나왔습니다', body: '실적 · 캘린더에서 예상과 실제를 확인하세요', close: '닫기' },
  en: { save: 'Notify me of this earnings result', saved: 'Earnings saved', title: 'Your saved earnings result is out', body: 'earnings · See expected vs actual in the calendar', close: 'Close' },
  ja: { save: '今回の決算結果を受け取る', saved: '決算を保存済み', title: '保存した決算の結果が出ました', body: '決算 · 決算カレンダーで予想と実際を確認', close: '閉じる' },
};
