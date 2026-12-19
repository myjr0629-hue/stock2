import { EARNINGS_CALENDAR_CACHE_KEY, EARNINGS_CALENDAR_LAST_GOOD_KEY, withConfirmedDates, type EarningsCalendarPayload } from '@/services/earningsCalendarService';
import { calendarOnlyAddition } from '@/services/earningsCalendarOnlyService';
import { readImpliedPack } from '@/services/earningsImpliedService';
import { readFrozenExpected } from '@/services/frozenExpectedService';
import { getFromCache } from '@/services/redisClient';
import { impliedForRow, impliedRowKey } from '@/lib/earnings/earningsImplied';
import { isFrozenTime } from '@/lib/earnings/frozenExpected';
import { stockCardEtTime } from '@/lib/app/watchlistInsights';
import { addDaysYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import type { WideEvent } from '@/lib/push/earningsEveWide';

// 넓힌 실적 전날 푸시 후보 — 앱 실적 화면과 같은 캘린더(없으면 마지막 정상본)·같은 변동폭 묶음(고정 시각 뒤엔 고정값).
// 변동폭이 없으면 pct=null(문구에서 숫자를 뺀다). 시총 상위 3개로 자르지 않는다(관심 종목 수로 고른다).
export async function readWideEvents(now: number): Promise<WideEvent[]> {
  const current = await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_CACHE_KEY);
  const calendar = current?.ok && current.rows?.length ? current
    : await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_LAST_GOOD_KEY);
  if (!calendar?.ok || !Array.isArray(calendar.rows)) return [];
  const today = etDateOf(now);
  const through = addDaysYmd(today, 2);
  const rows = (calendarOnlyAddition(withConfirmedDates(calendar).rows, now).rows as EarningsCalendarPayload['rows'])
    .filter(r => r && typeof r.ticker === 'string' && r.date >= today && r.date <= through && (r.hour === 'amc' || r.hour === 'bmo'));
  if (!rows.length) return [];
  const pack = await readImpliedPack();
  const frozen = await readFrozenExpected(rows, now, { pack, persist: false }).catch(() => new Map());
  return rows.map(row => {
    const pct = isFrozenTime(row, now) ? frozen.get(impliedRowKey(row.ticker, row.date))?.pct : impliedForRow(row, pack, now)?.pct;
    return {
      ticker: row.ticker, date: row.date, hour: row.hour, etTime: stockCardEtTime(row),
      epsActual: row.epsActual ?? null, revenueActual: row.revenueActual ?? null,
      pct: typeof pct === 'number' && Number.isFinite(pct) && pct > 0 ? pct : null,
    };
  });
}
