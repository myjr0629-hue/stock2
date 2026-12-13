import { addDaysYmd, weekdayOfYmd } from '@/lib/earningsWeek';
import type { CalendarImplied } from './calendarReportedImplied';

export function calendarScorecardWeek(date: string): string {
  return addDaysYmd(date, -((weekdayOfYmd(date) + 6) % 7));
}

export function calendarScorecardSummary(data: unknown, week: string): { n: number; withinCount: number } | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as { week?: unknown; summary?: { n?: unknown; withinCount?: unknown } };
  const n = value.summary?.n, within = value.summary?.withinCount;
  if (value.week !== week || typeof n !== 'number' || !Number.isInteger(n) || n <= 0
    || typeof within !== 'number' || !Number.isInteger(within) || within < 0 || within > n) return null;
  return { n, withinCount: within };
}

// 공개 영수증과 관문은 경계 바로 밖의 3.0001%가 +3.0%로 보이지 않도록 최대 네 자리를 보존한다.
export function receiptActualPctText(n: number): string {
  return `${n === 0 ? '' : n < 0 ? '−' : '+'}${Math.abs(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0')}%`;
}

export function calendarReaction(implied: CalendarImplied | null | undefined): string | null {
  if (implied?.reported !== true || typeof implied.actualPct !== 'number' || !Number.isFinite(implied.actualPct)
    || typeof implied.within !== 'boolean') return null;
  // toFixed 는 이진 부동소수점 때문에 1.15→1.1·2.55→2.5 로 내린다 — 앱의 다른 % 표시와 같은 반올림(0.05 올림)으로 맞춘다(관문 11041001)
  const abs = Math.round(Math.abs(implied.actualPct) * 10 + 1e-9) / 10;
  return `${implied.actualPct >= 0 ? '+' : '−'}${abs.toFixed(1)}%`;
}
