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
import { addDaysYmd } from '@/lib/earningsWeek';
// earningsImpliedService.IMPLIED_PACK_MAX_AGE_MS 와 같은 값(그 모듈은 공급사 코드까지 끌어와 여기서 import 하지 않는다).
const IMPLIED_PACK_MAX_AGE_MS = 48 * 3600_000;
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

type WeeklyEligibility = (events: { ticker: string; date: string }[]) => Promise<boolean[]>;

// 캘린더 라우트, SWR fetcher, 옵션 계산기는 부르지 않는다. 캘린더가 비면 마지막 정상 저장본까지만 읽는다.
export async function readWeeklyStocks(
  week: ReturnType<typeof nextPreviewWeek>, now: number, pendingOnly = false,
  fallback?: { through: string; clock: () => number; min?: number; confirmedOnly?: boolean; eligible?: WeeklyEligibility },
) {
  const [current, pack] = await Promise.all([
    getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_CACHE_KEY),
    getFromCache<ImpliedPack>(EARNINGS_IMPLIED_KEY),
  ]);
  const calendar = current?.ok && current.rows?.length ? current
    : await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_LAST_GOOD_KEY);
  if (!calendar?.ok || !Array.isArray(calendar.rows)) return [];
  const calendarRows = calendarOnlyAddition(withConfirmedDates(calendar).rows, now).rows as EarningsCalendarPayload['rows'];
  // 같은 캘린더·변동폭 묶음을 재사용한다. 주별로 순위를 매겨 먼 주의 대형주가 앞 주를 밀어내지 않게 한다.
  let { start, end } = week;
  while (true) {
    // ★관문 12180646: 원래 범위 밖(먼 주)은 «48시간 내 묶음 + 첫 만기 관측 일치»만 — 오래된 값·뒤 만기 값을 카드에 내지 않는다.
    const strict = start !== week.start;
    // 주간 푸시만 원래 주를 넘기면 회사 공지로 확정된 발표만 순위·발송 이력 조회에 넘긴다.
    const confirmedOnly = strict && fallback?.confirmedOnly;
    const inWeek = calendarRows.filter(r => r.date >= start && r.date <= end && (!confirmedOnly || r.dateStatus === 'confirmed'));
    const stocks = inWeek.length ? await rankWeeklyStocks(inWeek, pack, now, pendingOnly, strict, fallback?.eligible) : [];
    if (!pendingOnly || !fallback) return stocks;
    const pending = stocks.filter(s => stockReleasePending(s, fallback.clock()));
    if (pending.length >= (fallback.min ?? 1)) return pending;
    if (end >= fallback.through) return [];
    start = addDaysYmd(end, 1);
    const friday = addDaysYmd(end, 7);
    end = friday < fallback.through ? friday : fallback.through;
  }
}

async function rankWeeklyStocks(
  inWeek: EarningsCalendarPayload['rows'], pack: ImpliedPack | null, now: number, pendingOnly: boolean, strict: boolean, eligible?: WeeklyEligibility,
) {
  if (strict && !(pack?.v === 1 && Number.isFinite(pack.at) && now - pack.at <= IMPLIED_PACK_MAX_AGE_MS)) return [];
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
    if (strict) {
      if (!packed) return null;
      const seen = await earningsEventObservation(row.ticker, row.date, row.hour === 'bmo', null, false, undefined, { inferLegacyFirst: false });
      if (seen.first && seen.first !== packed.expiry) return null;
    }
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
  // 상위 3개를 자르기 전에 발송 이력을 빼야 같은 주의 후순위 종목도 남는다.
  const candidates = readings.filter(s => s !== null);
  const allowed = eligible && candidates.length ? await eligible(candidates) : null;
  const stocks = allowed ? candidates.filter((_, i) => allowed[i]) : candidates;
  if (!stocks.length) return [];
  const keys = stocks.flatMap(s => [FUNDAMENTALS_SWR_KEY(s.ticker), `cache:command:unified:v5:${s.ticker}`]);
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
