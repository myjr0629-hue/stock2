import type { GateReceipt } from '@/lib/app/gateValue';
import { CONFIRMED_EARNINGS, type ConfirmedEarnings } from '@/lib/earningsConfirmed';
import { addDaysYmd, phaseOf, selectWeekEntries } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { actualsKey } from '@/lib/earnings/earningsActuals';
import { calendarScorecardWeek } from '@/lib/earnings/calendarScorecardDisplay';
import { buildEarningsReceipts, type ReceiptRow } from '@/lib/earnings/earningsReceipts';
import { mgetFromCache } from '@/services/redisClient';

// 검증된 ET 시각(HH:MM)을 사용한다. 같은 장에서 시각이 있는 행을 우선하고 동률·모두 미공지는 티커순 마지막.
function isLater(a: ReceiptRow, b: ReceiptRow): boolean {
  if (a.date !== b.date) return a.date > b.date;
  if (a.hour !== b.hour) return a.hour === 'amc';
  if (a.etTime !== b.etTime) return (a.etTime ?? '') > (b.etTime ?? '');
  return a.ticker > b.ticker;
}

export type SelectGateReceipt = (ticker: string) => GateReceipt | undefined;

/** 카드 종목을 알기 전에 완료된 확정 일정 전체를 한 번에 읽는다. */
export async function readGateReceipts(
  now = Date.now(),
  schedule: readonly (ConfirmedEarnings & { dateStatus?: string })[] = CONFIRMED_EARNINGS,
): Promise<SelectGateReceipt | undefined> {
  const today = etDateOf(now);
  const recent = addDaysYmd(today, -14);
  const done = selectWeekEntries(schedule.filter(c => c.dateStatus !== 'est'), addDaysYmd(today, -120), today)
    .filter(c => c.date < today || phaseOf(c.date, c.hour, now) === 'done');
  if (!done.length) return;
  const values = await mgetFromCache<unknown>(done.map(c => actualsKey(c.ticker, c.date)));

  // 일정과 같은 인덱스의 저장본만 공개 영수증 규칙으로 검증한다.
  function validRow(i: number) {
    if (values[i] == null) return;
    const c = done[i];
    const [row] = buildEarningsReceipts(calendarScorecardWeek(c.date), [c], [values[i]], now).rows;
    if (row.provenance !== 'pre' || !row.expected || !row.actual || row.beyond == null) return;
    return { row, receipt: { ticker: row.ticker, implied: row.expected.pct, actual: row.actual.pct, date: row.date } };
  }

  return ticker => {
    const symbol = ticker.toUpperCase();
    // 직전 발표가 비어도 같은 종목의 이전 분기로 거슬러 가지 않는다.
    const last = done.findLastIndex(c => c.ticker === symbol);
    const own = last >= 0 ? validRow(last) : undefined;
    if (own) return own.receipt;

    // 대표는 최근 14일 중 가장 늦은 발표. 같은 날은 검증된 발표 시각까지 비교한다.
    let best: ReturnType<typeof validRow>;
    for (let i = done.length - 1; i >= 0 && done[i].date >= recent; i--) {
      if (best && done[i].date < best.row.date) break;
      if (done[i].ticker === symbol) continue;
      const candidate = validRow(i);
      if (candidate && (!best || isLater(candidate.row, best.row))) best = candidate;
    }
    return best?.receipt;
  };
}
