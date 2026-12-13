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

/** 확정 목록에서 직전 발표와 최근 대표 후보(가장 최근 발표 1건)만 한 번에 읽는다. 직전 기록이 비어도 그 전 분기로 거슬러 가지 않는다. */
export async function readGateReceipt(
  ticker: string, now = Date.now(),
  schedule: readonly (ConfirmedEarnings & { dateStatus?: string })[] = CONFIRMED_EARNINGS,
): Promise<GateReceipt | undefined> {
  const today = etDateOf(now);
  const recent = addDaysYmd(today, -14);
  const symbol = ticker.toUpperCase();
  const confirmed = schedule.filter(c => c.dateStatus !== 'est');
  const done = selectWeekEntries(confirmed, addDaysYmd(today, -120), today)
    .filter(c => phaseOf(c.date, c.hour, now) === 'done');
  const last = done.filter(c => c.ticker === symbol).pop();
  const candidates = done.filter(c => c === last || (c.ticker !== symbol && c.date >= recent));
  if (!candidates.length) return;

  const values = await mgetFromCache<unknown>(candidates.map(c => actualsKey(c.ticker, c.date)));
  // selectWeekEntries 순서를 유지해야 주별 영수증의 일정과 MGET 결과가 일치한다.
  const weeks = new Set(candidates.map(c => calendarScorecardWeek(c.date)));
  let offset = 0;
  let best: { row: ReceiptRow; receipt: GateReceipt } | undefined;
  for (const week of weeks) {
    const { rows } = buildEarningsReceipts(week, candidates, values.slice(offset), now);
    offset += rows.length;
    for (const row of rows) {
      // 출처를 따로 표시하지 않는 줄이므로 사후 복원·시점 미확인 예상은 쓰지 않는다.
      if (row.provenance !== 'pre' || !row.expected || !row.actual || row.beyond == null) continue;
      const receipt = { ticker: row.ticker, implied: row.expected.pct, actual: row.actual.pct, date: row.date };
      if (row.ticker === symbol) return receipt;
      // 대표 사례는 «가장 최근 발표» 1건 — 예상에 가까운 것을 고르면 맞은 사례만 보여주는 선택 편향이 된다(12/14 Claude 검토).
      if (!best || isLater(row, best.row)) best = { row, receipt };
    }
  }
  return best?.receipt;
}
