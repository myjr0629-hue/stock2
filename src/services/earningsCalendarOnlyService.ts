// ============================================================================
// [2026-10-31 T40] 앱 실적 캘린더(?scope=calendar)의 «캘린더 전용 대형주 행» — 덧붙이기·예상 변동폭 읽기
//   목록·범위는 lib/earningsCalendarOnly.ts 머리말. 라우트(/api/market/earnings-calendar)가 scope=calendar 일 때만 부른다.
//   공통 행·캘린더 캐시·변동폭 묶음(earnings:implied:v1)·브리프 크론 대상은 그대로다.
// ============================================================================

import { earningsCalendarUniverse, type EarningsRow } from '@/services/earningsCalendarService';
import { buildImpliedPack } from '@/services/earningsImpliedService';
import { attachImplied, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { CONFIRMED_EARNINGS, type ConfirmedEarnings } from '@/lib/earningsConfirmed';
import { CALENDAR_ONLY_EARNINGS, calendarOnlyEntries, withCalendarOnlyRows } from '@/lib/earningsCalendarOnly';
import { etDateOf } from '@/lib/marketCalendar';
import { getFromCache, setInCache } from '@/services/redisClient';

/** 공통 행(덮기 끝난 것)에 캘린더 전용 행을 덧붙인다. 실패하면 덧붙이지 않는다(기존 응답 그대로). */
export function calendarOnlyAddition(raw: any[], nowMs: number = Date.now(), list: readonly ConfirmedEarnings[] = CALENDAR_ONLY_EARNINGS): { rows: any[]; extra: any[] } {
  try {
    const { rows, added } = withCalendarOnlyRows(raw, etDateOf(nowMs), calendarOnlyEntries(earningsCalendarUniverse(), CONFIRMED_EARNINGS, list));
    if (!added.length) return { rows: raw, extra: [] };
    const addedSet = new Set(added);
    return { rows, extra: rows.filter((x) => addedSet.has(x.ticker)) };
  } catch {
    return { rows: raw, extra: [] };
  }
}

/** 같은 종목의 저장된 추정치를 빈 칸에만 잇는다. 회사 공지일과 3일 넘게 다르면 다른 분기일 수 있어 잇지 않는다. */
export function withStoredEstimates(rows: any[], extra: any[], stored: readonly EarningsRow[]): any[] {
  if (!extra.length || !stored.length) return rows;
  const only = new Set(extra.map((x) => x.ticker));
  const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
  return rows.map((x) => {
    if (!only.has(x.ticker) || x.epsEstimate != null || x.revenueEstimate != null) return x;
    const hit = stored.filter((s) => s.ticker === x.ticker && days(s.date, x.date) <= 3).sort((a, b) => days(a.date, x.date) - days(b.date, x.date))[0];
    return hit ? { ...x, epsEstimate: hit.epsEstimate, revenueEstimate: hit.revenueEstimate } : x;
  });
}

const WARM_KEY = 'earnings:implied:calendar-only:at';
const WARM_EVERY_MS = 150 * 60_000;
const WARM_DAYS = 21;
/**
 * 21일 안에 발표하는 캘린더 전용 종목의 월간 체인을 2시간 30분마다 한 번 확인해 관측 저장본(36시간)을 만든다.
 * 화면은 그 저장본만 읽는다. 429 가 나면 buildImpliedPack 이 나머지 조회를 멈춘다. 크론에서만 부른다.
 */
export async function warmCalendarOnlyImplied(raw: any[], deadlineMs: number, nowMs: number = Date.now()): Promise<{ skipped?: string; total?: number; withValue?: number }> {
  if (deadlineMs - nowMs < 10_000) return { skipped: 'deadline' };
  const last = Number(await getFromCache<number>(WARM_KEY).catch(() => null));
  if (last > 0 && nowMs - last < WARM_EVERY_MS) return { skipped: 'recent' };
  const until = etDateOf(nowMs + WARM_DAYS * 86_400_000);
  const near = calendarOnlyAddition(raw, nowMs).extra.filter((x) => x.date <= until);
  if (!near.length) return { skipped: 'none' };
  await setInCache(WARM_KEY, nowMs, 6 * 3600).catch(() => false);   // 먼저 적는다 — 실패해도 10분마다 다시 치지 않는다
  const pack = await buildImpliedPack(near.map((x) => ({ ticker: x.ticker, date: x.date, hour: x.hour })), nowMs, { probeMonthly: true, deadlineMs });
  return { total: near.length, withValue: Object.values(pack.cells).filter((c) => c.p != null).length };
}

/**
 * 캘린더 전용 행의 예상 변동폭 — «저장본에 있으면». 같은 문(buildImpliedPack → readImpliedMoveRows)을 월간 조회 없이(probeMonthly 끔)
 *   Redis 읽기로만 돈다(공급사 호출 0 · 저장 0). 인스턴스 메모 5분 · 1.5초 상한 · 실패 = 값 없음(«—»).
 */
const EXTRA_IMPLIED_TTL_MS = 5 * 60_000;
let memo: { at: number; key: string; pack: ImpliedPack } | null = null;
/** 시험용 */
export function _resetCalendarOnlyImpliedMemo(): void { memo = null; }

export async function attachCalendarOnlyImplied(extra: any[]): Promise<{ rows: any[]; count: number }> {
  if (!extra.length) return { rows: [], count: 0 };
  try {
    const now = Date.now();
    const key = `${etDateOf(now)}|${extra.map((x) => `${x.ticker}|${x.date}|${x.hour || ''}`).join(',')}`;
    let pack = memo && memo.key === key && now - memo.at < EXTRA_IMPLIED_TTL_MS ? memo.pack : null;
    if (!pack) {
      // probeMonthly 를 넘기지 않는다 = 월간 조회(공급사) 없음. 저장(setInCache)도 하지 않는다.
      pack = await buildImpliedPack(extra.map((x) => ({ ticker: x.ticker, date: x.date, hour: x.hour })), now, { deadlineMs: now + 1_500 });
      memo = { at: now, key, pack };
    }
    const m = attachImplied(extra, pack);
    return { rows: m.rows, count: m.count };
  } catch {
    return { rows: extra.map((r) => ({ ...r, implied: null })), count: 0 };
  }
}
