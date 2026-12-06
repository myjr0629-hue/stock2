import { EARNINGS_CALENDAR_CACHE_KEY, EARNINGS_CALENDAR_LAST_GOOD_KEY, withConfirmedDates, type EarningsCalendarPayload } from '@/services/earningsCalendarService';
import { calendarOnlyAddition } from '@/services/earningsCalendarOnlyService';
import { earningsEventObservation } from '@/services/earningsMonthlyProbe';
import { earningsObservationRow } from '@/services/impliedMoveService';
import { getFromCache, mgetFromCache } from '@/services/redisClient';
import { FUNDAMENTALS_SWR_KEY, sourceFetchedAt } from '@/services/fundamentalsSession';
import { EARNINGS_IMPLIED_KEY, earningsObservationKey, impliedForRow, impliedRowKey, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { isFrozenTime } from '@/lib/earnings/frozenExpected';
import { readFrozenExpected } from '@/services/frozenExpectedService';
import { stockCardEtTime, stockReleasePending } from '@/lib/app/watchlistInsights';
import { topWeeklyStocks, type nextPreviewWeek } from '@/lib/push/weeklyPreview';

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

type CapFields = { marketCap?: number; _sourceFetchedAt?: number; _ts?: number };
type CapCopy = { data?: CapFields; fundamentals?: CapFields; timestamp?: number };

function capCopy(fields: CapFields | undefined, timestamp: number | undefined, key: string) {
  const value = positiveNumber(fields?.marketCap);
  if (value === null) return null;
  const at = sourceFetchedAt(fields) ?? positiveNumber(fields?._ts) ?? positiveNumber(timestamp);
  return { value, at, key };
}

// 캘린더 라우트, SWR fetcher, 옵션 계산기는 부르지 않는다. 캘린더가 비면 마지막 정상 저장본까지만 읽는다.
export async function readWeeklyStocks(week: ReturnType<typeof nextPreviewWeek>, now: number, pendingOnly = false) {
  const [current, pack] = await Promise.all([
    getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_CACHE_KEY),
    getFromCache<ImpliedPack>(EARNINGS_IMPLIED_KEY),
  ]);
  const calendar = current?.ok && current.rows?.length ? current
    : await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_LAST_GOOD_KEY);
  if (!calendar?.ok || !Array.isArray(calendar.rows)) return [];
  const calendarRows = calendarOnlyAddition(withConfirmedDates(calendar).rows, now).rows as EarningsCalendarPayload['rows'];
  const inWeek = calendarRows.filter(r => r.date >= week.start && r.date <= week.end);
  const rows = pendingOnly
    ? inWeek.map(r => ({ ...r, etTime: stockCardEtTime(r) })).filter(r => stockReleasePending(r, now))
    : inWeek;
  const frozen = await readFrozenExpected(rows, now, { pack, persist: false });
  const readings = await Promise.all(rows.map(async row => {
    const event = { ticker: row.ticker, date: row.date, hour: row.hour, ...(pendingOnly && row.etTime && { etTime: row.etTime }) };
    const rowKey = impliedRowKey(row.ticker, row.date);
    if (isFrozenTime(row, now)) {
      const value = frozen.get(rowKey);
      return value?.expiry ? { ...event, pct: value.pct, expiry: value.expiry, source: value.src, sourceKey: null } : null;
    }
    const packed = impliedForRow(row, pack, now);
    if (packed) return { ...event, pct: packed.pct, expiry: packed.expiry, source: 'pack', sourceKey: EARNINGS_IMPLIED_KEY };

    const sameDay = row.hour === 'bmo';
    const observed = await earningsEventObservation(row.ticker, row.date, sameDay, null, false, undefined, { inferLegacyFirst: false });
    const move = observed.im ?? observed.candidate;
    const packFirst = pack?.v === 1 ? pack.cells?.[rowKey]?.f : null;
    const first = packFirst ?? observed.first;
    if (!move || !first || !/^\d{4}-\d{2}-\d{2}$/.test(first) || move.expiry !== first || (observed.first && observed.first !== first)) return null;
    const pct = earningsObservationRow(row.ticker, move).impliedMovePct;
    if (pct == null || !(pct > 0)) return null;
    return { ...event, pct, expiry: first, source: 'observation', sourceKey: earningsObservationKey(row.ticker, row.date, sameDay) };
  }));
  const stocks = readings.filter(s => s !== null);
  const keys = stocks.flatMap(s => [FUNDAMENTALS_SWR_KEY(s.ticker), `cache:command:unified:v4:${s.ticker}`]);
  const copies = await mgetFromCache<CapCopy>(keys);
  return topWeeklyStocks(stocks.map((stock, i) => {
    const direct = copies[2 * i];
    const unified = copies[2 * i + 1];
    const directCap = capCopy(direct?.data, direct?.timestamp, keys[2 * i]);
    const unifiedCap = capCopy(unified?.fundamentals, unified?.timestamp, keys[2 * i + 1]);
    // 3차 관문: 통합 캐시는 다른 필드 갱신에도 저장 시각이 바뀐다 → 시각 비교 대신 직접 시총 우선, 없을 때만 통합 사본
    const latest = directCap ?? unifiedCap;
    return { ...stock, marketCap: latest?.value ?? null, marketCapSourceKey: latest?.key ?? null, marketCapAsOf: latest?.at ?? null };
  }));
}
