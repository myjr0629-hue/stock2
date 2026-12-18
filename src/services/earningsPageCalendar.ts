import { getFromCache } from './redisClient';
import { EARNINGS_CALENDAR_CACHE_KEY, EARNINGS_CALENDAR_LAST_GOOD_KEY, withConfirmedDates, type EarningsCalendarPayload } from './earningsCalendarService';
import { applyConfirmedEarnings } from '@/lib/earningsConfirmed';
import { CALENDAR_ONLY_EARNINGS } from '@/lib/earningsCalendarOnly';
import { calendarOnlyAddition } from './earningsCalendarOnlyService';
import { etDateOf } from '@/lib/marketCalendar';
import { isDatePage } from '@/lib/seo/earningsPage';

async function readCalendar(): Promise<EarningsCalendarPayload | null> {
  const ok = (p: any): p is EarningsCalendarPayload => Boolean(p && p.ok === true && Array.isArray(p.rows));
  const cur = await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_CACHE_KEY).catch(() => null);
  if (ok(cur) && cur.rows.length) return cur;
  const last = await getFromCache<EarningsCalendarPayload>(EARNINGS_CALENDAR_LAST_GOOD_KEY).catch(() => null);
  return ok(last) && last.rows.length ? last : null;
}

// 종목 상세만 확장 행을 읽는다. 회사 공지로 FMP에 없는 확장 종목을 만들지 않는다.
export async function readPageCalendar(nowMs: number) {
  const raw = await readCalendar();
  if (!raw) return null;
  const common = withConfirmedDates(raw);
  const extra = Array.isArray(raw.pageRows) ? raw.pageRows.filter(r => isDatePage(r?.ticker)) : [];
  if (!extra.length) return { ...common, calendarOnly: [] };
  const extension = applyConfirmedEarnings(extra, etDateOf(nowMs), {
    confirmed: CALENDAR_ONLY_EARNINGS, pending: [], universe: new Set(extra.map(r => r.ticker)),
  });
  // 덮기 과정에서 날짜 행이 없던 분기를 새로 만들지 않는다.
  const added = new Set(extension.added);
  const rows = common.rows.concat(extension.rows.filter(r => !added.has(r.ticker) || r.dateStatus !== 'confirmed'));
  // 앱과 같은 공통 행에서 전용 일정을 고른다. 상세용 행이 이미 섞이면 같은 종목의 공지가 제외된다.
  return { ...common, rows, calendarOnly: calendarOnlyAddition(common.rows, nowMs).extra };
}
