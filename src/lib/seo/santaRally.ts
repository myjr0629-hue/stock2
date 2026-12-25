// 「산타랠리」 공개 화면의 계산 — 기간은 거래일 달력에서, 과거 기록은 S&P 500 지수 종가에서(2026-12-24 직접 계산·재검산). 순수 함수.
// 정의: 12월 마지막 5거래일 + 1월 첫 2거래일(Stock Trader's Almanac). 기준값은 그 직전 거래일 종가.
import { etDateOf, isNonTradingDay } from '@/lib/marketCalendar';

/** 1950~2025년에 시작한 76번의 등락률(%) */
export const SANTA_FIRST_YEAR = 1950;
export const SANTA_RETURNS: readonly number[] = [3.55, 1.57, 1.79, 1.66, 2.97, -0.90, 1.15, 3.52, 3.63, 2.43, 1.69, 0.38, 1.72, 2.29, 0.57, 0.08, -1.40, 0.30, -1.16, 3.58, 1.89, 1.34, 3.12, 6.69, 7.20, 4.34, 0.82, -0.30, 3.26, -2.20, 1.97, -1.85, 1.17, 1.99, -0.57, 1.11, 2.37, 2.16, 0.92, 4.05, -2.97, 5.68, -1.07, -0.10, 0.22, 1.77, 0.15, 4.04, 1.32, -4.04, 5.70, 1.78, 1.25, 2.39, -1.82, 0.42, 0.003, -2.51, 7.45, 1.42, 1.07, 1.86, 2.04, 0.18, -2.96, -2.30, 0.43, 1.06, 1.29, 0.34, 1.00, 1.43, 0.80, -0.88, -0.53, -0.11];
/** 랠리가 끝난 해의 연간 등락률(지수, 배당 제외) — 1951~2025년 75번. 랠리 하락 뒤의 해와 상승 뒤의 해 */
export const SANTA_NEXT_YEAR = { afterDown: { n: 17, up: 12, avg: 6.7 }, afterUp: { n: 58, up: 43, avg: 10.2 } } as const;
/** 한 해의 마지막·첫 거래일 하루 등락(S&P 500 지수 종가, 2026-12-25 직접 계산). 마지막 1950~2025 · 첫 1951~2026. 해가 지나도 맞는 말이 되게 연도를 함께 적는다. */
export const YEAR_EDGE = { last: { n: 76, up: 44, early: { n: 56, up: 38 }, late: { n: 20, up: 6 } }, first: { n: 76, up: 38, avg: 0.15 } } as const;

/** 첫 5거래일·1월 뒤 «나머지 기간»의 S&P 500(지수 종가, 배당 제외) — 1951~2025년 75번, 2026-12-26 직접 계산. 앞 구간의 상승을 두 번 세지 않게 그 뒤 구간만 잰다. */
export const EARLY_YEAR = {
  five: { up: { n: 48, rose: 37, avg: 12.2 }, down: { n: 27, rose: 15, avg: 3.3 } },
  jan: { up: { n: 45, rose: 39, avg: 12.1 }, down: { n: 30, rose: 18, avg: 2.1 } },
} as const;

const shift = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
export type SantaSeason = { year: number; base: string; days: string[] };
/** 지금 보여 줄 시즌 — 1월에는 작년 12월에 시작한 것 */
export function santaSeason(now: number): SantaSeason {
  const today = etDateOf(now), y = Number(today.slice(0, 4)), year = today.slice(5, 7) === '01' ? y - 1 : y;
  const dec: string[] = [], jan: string[] = [];
  for (let d = `${year}-12-31`; dec.length < 6; d = shift(d, -1)) if (!isNonTradingDay(d)) dec.unshift(d);
  for (let d = `${year + 1}-01-01`; jan.length < 2; d = shift(d, 1)) if (!isNonTradingDay(d)) jan.push(d);
  return { year, base: dec[0], days: [...dec.slice(1), ...jan] };
}

export type SantaScore = { state: 'before' } | { state: 'pending' } | { state: 'running' | 'done'; date: string; count: number; pct: number };
/** 올해 성적 — 확정 종가만. 기준일이나 기간 안의 종가가 없으면 숫자를 만들지 않는다. */
export function santaScore(s: SantaSeason, hist: { dates: string[]; closes: number[] } | null, now: number): SantaScore {
  const at = (d: string) => hist && hist.dates.length === hist.closes.length ? hist.closes[hist.dates.indexOf(d)] : undefined;
  const base = at(s.base), done = s.days.filter((d) => at(d) != null), last = done[done.length - 1];
  if (base == null || !last) return { state: etDateOf(now) > s.days[0] ? 'pending' : 'before' };
  const count = s.days.indexOf(last) + 1;
  return { state: count === s.days.length ? 'done' : 'running', date: last, count, pct: (at(last)! / base - 1) * 100 };
}

export function santaStats() {
  const v = SANTA_RETURNS; let streak = 0;
  for (let i = v.length - 1; i >= 0 && v[i] < 0; i--) streak++;
  return { n: v.length, up: v.filter((x) => x > 0).length, avg: v.reduce((a, b) => a + b, 0) / v.length, streak };
}
export const signed = (x: number, digits = 2) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(digits)}%`;

/** 다른 화면에서 이 화면으로 가는 말 — 철(12/10~1/10)에만. 그 밖에는 null */
export function santaLink(l: 'en' | 'ko' | 'ja', now = Date.now()): string | null {
  const md = etDateOf(now).slice(5);
  return md >= '12-10' || md <= '01-10' ? { en: 'Santa Claus rally: dates and odds', ko: '산타랠리 기간과 확률', ja: 'サンタクロースラリーの期間と確率' }[l] : null;
}

/** 새해 다섯 번째 거래일 — 기간의 마지막 날(두 번째 거래일)에서 세 거래일 뒤 */
export function fifthTradingDay(s: SantaSeason): string {
  let d = s.days[6];
  for (let n = 0; n < 3;) { d = shift(d, 1); if (!isNonTradingDay(d)) n++; }
  return d;
}
