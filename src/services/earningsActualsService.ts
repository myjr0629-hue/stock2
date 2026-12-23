import { fmpFetch } from '@/lib/fmpClient';
// ============================================================================
// 실적 발표의 «실제 반응» 기록 — 읽기(페이지) · 채우기(크론) (2026-10-14)
//
// 읽기(페이지 경로): Redis mget 한 번뿐 — 벤더 0 · 쓰기 0. 실패하면 빈 결과(페이지는 이 칸만 비운다, 던지지 않는다).
// 채우기(크론 /api/cron/earnings-actuals, 평일 아침 2번 + 마감 뒤 30분 간격):
//   ① 예상 변동폭 «발표 전 마지막 정규장 종가 기준 관측» 저장 (2026-10-30 — INTC 10/30 만기 9.2·14.4·6.9 흔들림 수리)
//      정본 = 그 발표의 «마감 관측»(earningsMonthlyProbe: 공급사 EOD 마감 호가 ÷ 같은 날 공식 종가)뿐. 장중·장 마감 뒤 실시간 합성가는 쓰지 않는다.
//      기준 세션 = 장후(AMC) 발표일 · 장전(BMO) 직전 거래일 — 관측 세션이 정확히 이 날일 때만 저장한다.
//      한 번 저장된 expected 는 덮지 않는다. 관측이 없거나 저장이 실패하면 비워 두고 다음 회차가 다시 본다
//      (공급사 EOD 가 늦게 와도 반응일 정규장 마감 전까지는 직접 조회, 그 뒤로도 저장된 관측은 읽는다).
//   ② 실제 반응 계산 — 반응일 정규장 마감 + 30분 뒤에 Intrinio 일봉으로 (기준일 종가 → 반응일 종가) 등락률.
//      독립 공급사(FMP, 분할 미조정 종가)와 두 날짜 모두 같을 때만 «대조 일치(check: fmp)»로 표시한다.
//      두 공급사가 다르면 저장하지 않는다(다음 회차가 다시 본다). FMP 가 없으면 Intrinio 단독으로 저장하고 그렇게 표시한다.
// 키: earnings:actuals:v1:{TICKER}:{발표일} (TTL 없음, EC2 레디스 중심 · 쓰기마다 Upstash 사본(읽지 않는 백업 — 복구는 restoreActualsFromMirror) — T56b 11/5) · 한 발표당 0.5KB.
// ============================================================================

import { CONFIRMED_EARNINGS, type ConfirmedEarnings } from '@/lib/earningsConfirmed';
import { addDaysYmd } from '@/lib/earningsWeek';
import {
  ACTUAL_SETTLE_MS, ACTUALS_KEY_PREFIX, MAX_PLAUSIBLE_MOVE_PCT, actualsKey, actualsLatestKey, parseLatestPointer, closesAgree, isReactionFinal, parseRecord, pctChange,
  reactionFinalAt, reactionSessions, type ActualMove, type ActualsRecord, type ExpectedSnap, type ReportHour,
} from '@/lib/earnings/earningsActuals';
import { daysBetweenYmd, etDateOf, etLastClosedSessionDate } from '@/lib/marketCalendar';
import { getDailyAggregates } from '@/services/intrinioClient';
import { collectorFirstExpiryAfter, earningsObservationRow, type ImpliedMoveRow } from '@/services/impliedMoveService';
import { scorecardPairOf } from '@/lib/earnings/earningsScorecard';
import { backfillExpectedFromEodChain, type ExpectedBackfillFn } from '@/services/earningsExpectedBackfill';
import { Redis } from '@upstash/redis';
import { actualsMirrorConfigured, getAuthoritativeCache, listActualsMirror, mgetFromCache, repairActualsMirror, setActualsWithoutTtl, setAuthoritativeCache } from '@/services/redisClient';

export const recordMapKey = (ticker: string, date: string): string => `${String(ticker).toUpperCase()}|${date}`;

/** 페이지가 읽는 문 — 항목 순서와 무관한 Map(키: «티커|발표일»). 실패·빈 값은 조용히 빈 Map. */
export async function readActualRecords(entries: ReadonlyArray<{ ticker: string; date: string }>): Promise<Map<string, ActualsRecord>> {
  const out = new Map<string, ActualsRecord>();
  if (!entries.length) return out;
  try {
    const vals = await mgetFromCache<unknown>(entries.map((e) => actualsKey(e.ticker, e.date)));
    entries.forEach((e, i) => {
      const rec = parseRecord(vals[i]);
      if (rec && rec.ticker === e.ticker.toUpperCase() && rec.date === e.date) out.set(recordMapKey(e.ticker, e.date), rec);
    });
  } catch { /* 읽기 실패 — 이 칸만 비운다 */ }
  return out;
}

// ── 종가 원천 ────────────────────────────────────────────────────────────────

export interface DailyClose { date: string; close: number }
export type BarsFn = (ticker: string, from: string, to: string) => Promise<DailyClose[]>;

/** Intrinio 일봉(우리 API 와 같은 원천) — 날짜는 UTC 자정 도장 = 거래일 그 자체. */
export const intrinioCloses: BarsFn = async (ticker, from, to) => {
  const agg = await getDailyAggregates(ticker, from, to, { sort: 'asc', limit: 40 });
  return (agg?.results || [])
    .map((r: any) => ({ date: new Date(Number(r.t)).toISOString().slice(0, 10), close: Number(r.c) }))
    .filter((r: DailyClose) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.close > 0);
};

/** FMP 분할 미조정 종가(독립 공급사) — 키가 없거나 실패하면 null(대조만 건너뛴다). */
export const fmpCloses: BarsFn = async (ticker, from, to) => {
  const key = process.env.FMP_API_KEY;
  if (!key) throw new Error('fmp_key_missing');
  const u = `https://financialmodelingprep.com/stable/historical-price-eod/non-split-adjusted?symbol=${encodeURIComponent(ticker)}&from=${from}&to=${to}&apikey=${encodeURIComponent(key)}`;
  const res = await fmpFetch(u, 'earnings', { timeoutMs: 8000 });
  if (!res) throw new Error('fmp_budget');
  if (!res.ok) throw new Error(`fmp_http_${res.status}`);
  const j: any = await res.json();
  if (!Array.isArray(j)) throw new Error('fmp_shape');
  return j
    // non-split-adjusted 엔드포인트의 종가는 필드 이름이 adjClose 다(값은 분할 미조정 — 10/14 실측: JPM 10/13 adjClose 331.43 = 일봉 종가). close 가 있으면 close.
    .map((r: any) => ({ date: String(r?.date || '').slice(0, 10), close: Number(r?.close ?? r?.adjClose) }))
    .filter((r: DailyClose) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.close > 0);
};

// ── 채우기 ───────────────────────────────────────────────────────────────────

/** 그 발표의 마감 관측 한 건(없으면 null). probe=true 면 저장본이 기준 세션이 아닐 때 공급사 EOD 를 직접 조회한다(공유 관측 키엔 쓰지 않는다). */
export type ObservationFn = (c: { ticker: string; date: string; hour: ReportHour }, probe: boolean, deadlineMs?: number) => Promise<ImpliedMoveRow | null>;

export const readEarningsObservation: ObservationFn = async (c, probe, deadlineMs) => {
  const { earningsEventObservation } = await import('@/services/earningsMonthlyProbe');
  const { im, first } = await earningsEventObservation(c.ticker, c.date, c.hour === 'bmo', null, probe, deadlineMs, { pastDays: LOOKBACK_DAYS, save: false });
  // [10/31] 영수증 예상값도 «발표 직후 첫 만기»로 확인된 관측만 — 첫 만기를 모르는 옛 월물 관측은 쓰지 않는다(null → 직접 조회 경로로).
  if (!(im && first && im.expiry === first)) return null;
  // 관측 뒤 수집기 목록에 더 이른 발표 뒤 만기가 들어왔으면 그것이 첫 만기다 — 관측의 뒤 만기 값을 영수증 예상값으로 쓰지 않는다(관문 10311226 A).
  const listedFirst = await collectorFirstExpiryAfter(c.ticker, c.date, c.hour);
  if (listedFirst && listedFirst < first) return null;
  return earningsObservationRow(c.ticker, im);
};

export interface CycleDeps {
  readObservation?: ObservationFn;
  /** 반응일이 끝난 뒤 빈 expected 를 기준 세션 EOD 체인으로 되살린다. deps 를 주입한 호출은 이것도 주입해야 돈다. */
  backfillExpected?: ExpectedBackfillFn;
  runLock?: RunLock;
  bars?: BarsFn;
  fmp?: BarsFn;
}
export interface CycleReport {
  /** 이번 회차가 쓰기 잠금을 실제로 얻었는가('ok'만 true — busy·unavailable·dryRun 은 false). 실적 결과 알림 단계는 이것이 true 일 때만 돈다. */
  lockAcquired: boolean;
  now: number;
  today: string;
  considered: number;
  expectedSaved: string[];
  actualsSaved: string[];
  /** 대조 보강 결과 — «티커|발표일:fmp» 또는 «:mismatch-dropped» */
  rechecked: string[];
  skipped: Array<{ key: string; reason: string }>;
}

const hourOf = (c: ConfirmedEarnings): ReportHour | null => (c.hour === 'bmo' || c.hour === 'amc' ? c.hour : null);
/** 크론이 보는 창 — 발표일이 오늘 −10일 ~ +5일 */
const LOOKBACK_DAYS = 10;
const LOOKAHEAD_DAYS = 5;
/** 반응일이 이만큼(일) 넘게 지난 기록은 자동으로 채우지 않는다(낡은 일봉을 새 값처럼 쓰지 않게 — 수동 보강 몫) */
const MAX_AGE_DAYS = 8;
/** 한 회차에서 새로 계산하는 최대 종목 수(maxDuration 60초 보호) */
const MAX_ACTUALS_PER_RUN = 12;
/** Intrinio 단독으로 저장된 기록을 FMP 로 다시 대조하는 기간 — 저장 뒤 4일 */
const RECHECK_WINDOW_MS = 4 * 24 * 3600_000;
/**
 * «마감 직후 임시 종가» 방어 — 일봉 확정 시각(마감+30분) «뒤 2시간 안에» 저장한 기록은 그 2시간이 지난 뒤 한 번 더 읽어 같은지 본다.
 * 근거(10/13 실측, 운영 세션 가격 무결성 수리): 마감 교차(closing cross)의 늦은 체결이 반영되며 일봉이 한동안 임시값이었다(AZZ 137.16 → 최종 136.71 — 0.3%p).
 */
const SETTLE_MS = ACTUAL_SETTLE_MS;

/** 한 회차에서 공급사 EOD 를 직접 조회하는 expected 최대 종목 수 · 그 시간 상한 */
const MAX_EXPECTED_PROBES_PER_RUN = 6;
const EXPECTED_PROBE_BUDGET_MS = 15_000;
/** 한 회차에서 지난 발표의 expected 를 되살리는 최대 종목 수(종목당 공급사 호출 3번) */
const MAX_EXPECTED_BACKFILLS_PER_RUN = 2;
const EXPECTED_BACKFILL_TIMEOUT_MS = 12_000;
/** 회차 시작부터 이 시간이 지나면 직접 조회를 시작하지 않는다(크론 maxDuration 60초 — 저장할 시간을 남긴다) */
const EXPECTED_PROBE_RUN_CAP_MS = 40_000;

async function saveRecord(rec: ActualsRecord): Promise<boolean> {
  return setActualsWithoutTtl(actualsKey(rec.ticker, rec.date), rec).catch(() => false);
}

/**
 * 크론 쓰기 — 쓰기 직전 그 키를 EC2 엄격 읽기로 다시 보고, 같은 EC2 에만 쓴다(Upstash 로 새지 않는다).
 *   EC2 를 못 읽음 → 쓰지 않는다(다음 회차) · 읽은 값이 기록 모양이 아니면 그 건만 건너뛴다.
 *   저장된 expected 는 그대로 둔다 · 저장된 actual 도 이번 회차가 그 actual 을 보고 바꾼 경우(③-0·③)가 아니면 그대로 둔다.
 *   (묶음 mget 은 실패를 빈 값으로 돌려준다 — 그 빈 값을 믿고 쓰면 기존 expected·actual 을 지울 수 있었다.)
 *   EC2 장애 중 Upstash 폴백 쓰기는 main 에서도 되읽히지 않았다(이 접두사는 Upstash 보충 대상이 아니라 EC2 복구 뒤엔 안 보인다) —
 *   쓰지 않고 다음 회차가 다시 계산·재검증한다.
 */
async function saveMerged(rec: ActualsRecord, actualTouched: boolean): Promise<'ok' | 'kept_expected' | 'read_failed' | 'invalid_record' | 'save_failed'> {
  const key = actualsKey(rec.ticker, rec.date);
  const read = await getAuthoritativeCache<unknown>(key).catch(() => ({ ok: false, value: null }));
  if (!read.ok) return 'read_failed';
  let out = rec, kept = false;
  if (read.value != null) {
    const stored = parseRecord(read.value);
    if (!stored || stored.ticker !== rec.ticker || stored.date !== rec.date) return 'invalid_record';
    if (stored.expected) { kept = true; out = { ...out, expected: stored.expected }; }
    if (!actualTouched && stored.actual) out = { ...out, actual: stored.actual };
  }
  const ok = await setAuthoritativeCache(key, out).catch(() => false);
  if (!ok) return 'save_failed';
  return kept ? 'kept_expected' : 'ok';
}

/**
 * 회차 겹침 방지(Upstash SET NX 90초 — earningsImpliedLock 과 같은 방식). 겹친 두 회차가 같은 빈 기록에 서로 다른 expected 를 쓰지 않게.
 *   'busy' = 다른 회차가 도는 중 → 이번 회차는 쉰다 · 'unavailable' = 잠금 저장소 불가 → actual 흐름은 main 그대로, expected 만 쓰지 않는다.
 */
export type RunLock = () => Promise<'ok' | 'busy' | 'unavailable'>;
export const ACTUALS_RUN_LOCK_SEC = 90;
const RUN_LOCK_SEC = ACTUALS_RUN_LOCK_SEC;
let lockClient: Redis | undefined;
export const acquireActualsRunLock: RunLock = async () => {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return 'unavailable';
  try {
    lockClient ??= new Redis({ url, token, retry: { retries: 0 } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const got = await Promise.race([
      lockClient.set(`${ACTUALS_KEY_PREFIX}:run-lock`, String(Date.now()), { nx: true, ex: RUN_LOCK_SEC }),
      new Promise<'timeout'>((res) => { timer = setTimeout(() => res('timeout'), 2500); }),
    ]).finally(() => clearTimeout(timer));
    if (got === 'timeout') return 'unavailable';
    return got === 'OK' ? 'ok' : 'busy';
  } catch { return 'unavailable'; }
};

export async function runActualsCycle(opts: { nowMs?: number; list?: readonly ConfirmedEarnings[]; deps?: CycleDeps; dryRun?: boolean } = {}): Promise<CycleReport> {
  const runStart = Date.now();
  const now = opts.nowMs ?? runStart;
  const today = etDateOf(now);
  const list = opts.list ?? CONFIRMED_EARNINGS;
  const bars = opts.deps?.bars ?? intrinioCloses;
  const fmp = opts.deps?.fmp ?? fmpCloses;
  const report: CycleReport = { now, today, considered: 0, expectedSaved: [], actualsSaved: [], rechecked: [], skipped: [], lockAcquired: false };
  const lo = addDaysYmd(today, -LOOKBACK_DAYS);
  const hi = addDaysYmd(today, LOOKAHEAD_DAYS);

  const cands = list.filter((c) => hourOf(c) && c.date >= lo && c.date <= hi);
  report.considered = cands.length;
  if (!cands.length) return report;
  // 쓰는 회차만 잠근다(dryRun 은 쓰지 않으므로 실제 회차를 막지 않게 잠그지 않는다)
  const lock = opts.dryRun ? 'ok' : await (opts.deps?.runLock ?? acquireActualsRunLock)().catch(() => 'unavailable' as const);
  report.lockAcquired = !opts.dryRun && lock === 'ok';
  if (lock === 'busy') { report.skipped.push({ key: '*', reason: 'run_locked' }); return report; }
  const recs = await readActualRecords(cands);
  const dirty = new Map<string, ActualsRecord>();
  const recOf = (c: ConfirmedEarnings): ActualsRecord => dirty.get(recordMapKey(c.ticker, c.date)) ?? recs.get(recordMapKey(c.ticker, c.date))
    ?? { v: 1, ticker: c.ticker.toUpperCase(), date: c.date, hour: hourOf(c)!, expected: null, actual: null, at: now };
  const skip = (c: ConfirmedEarnings, reason: string) => report.skipped.push({ key: recordMapKey(c.ticker, c.date), reason });

  // ② 실제 반응 — 반응일 일봉이 확정된 종목
  let computed = 0;
  const computedNow = new Set<string>();
  /** ③-0·③ 이 «저장본의 actual 을 보고» 바꾼 기록 — 쓰기 때 이 actual 만 그대로 쓴다(나머지는 저장본 actual 을 지킨다) */
  const actualTouched = new Set<string>();
  const touchActual = (c: ConfirmedEarnings, rec: ActualsRecord) => {
    dirty.set(recordMapKey(c.ticker, c.date), rec);
    actualTouched.add(recordMapKey(c.ticker, c.date));
  };
  for (const c of cands) {
    const cur = recOf(c);
    if (cur.actual) continue;
    const rs = reactionSessions(c.date, c.hour);
    if (!rs) { skip(c, 'actual:no_sessions'); continue; }
    if (!isReactionFinal(rs.react, now)) { skip(c, 'actual:not_final'); continue; }
    if ((daysBetweenYmd(rs.react, today) ?? 0) > MAX_AGE_DAYS) { skip(c, 'actual:too_old'); continue; }
    if (computed >= MAX_ACTUALS_PER_RUN) { skip(c, 'actual:run_cap'); continue; }
    computed++;
    try {
      const from = addDaysYmd(rs.base, -4);
      const main = await bars(c.ticker, from, rs.react);
      const b = main.find((x) => x.date === rs.base), r = main.find((x) => x.date === rs.react);
      if (!b || !r) { skip(c, `actual:bar_missing(${b ? '' : rs.base}${!b && !r ? ',' : ''}${r ? '' : rs.react})`); continue; }
      const pct = pctChange(b.close, r.close);
      if (pct == null || Math.abs(pct) > MAX_PLAUSIBLE_MOVE_PCT) { skip(c, `actual:implausible(${pct})`); continue; }
      let check: ActualMove['check'] = null;
      try {
        const other = await fmp(c.ticker, rs.base, rs.react);
        const ob = other.find((x) => x.date === rs.base), or = other.find((x) => x.date === rs.react);
        if (ob && or) {
          if (!closesAgree(b.close, ob.close) || !closesAgree(r.close, or.close)) {
            console.warn(`[EarningsActuals] vendor_mismatch ${c.ticker} ${c.date}: intrinio ${b.close}→${r.close} fmp ${ob.close}→${or.close}`);
            skip(c, `actual:vendor_mismatch(${b.close}/${ob.close},${r.close}/${or.close})`);
            continue;
          }
          check = 'fmp';
        } else {
          skip(c, `fmp:bar_missing(${ob ? '' : rs.base}${!ob && !or ? ',' : ''}${or ? '' : rs.react})`);
        }
      } catch (e: any) {
        // 대조 불가 — Intrinio 단독으로 저장하고 그렇게 표시한다(다음 회차가 «대조 보강»으로 다시 본다)
        skip(c, `fmp:unavailable(${String(e?.message || e).slice(0, 40)})`);
      }
      const actual: ActualMove = { pct, baseDate: rs.base, baseClose: b.close, reactDate: rs.react, reactClose: r.close, src: 'intrinio-daily', check, at: now };
      dirty.set(recordMapKey(c.ticker, c.date), { ...cur, actual, at: now });
      computedNow.add(recordMapKey(c.ticker, c.date));
      report.actualsSaved.push(`${c.ticker}|${c.date}:${pct}${check ? '' : ':single'}`);
    } catch (e: any) {
      skip(c, `actual:error(${String(e?.message || e).slice(0, 60)})`);
    }
  }

  // ③-0 «확정 뒤 재확인» — 일봉 확정(마감+30분) 직후 2시간 안에 저장한 기록은 2시간이 지난 뒤 한 번 더 읽는다(마감 직후 임시 종가 방어).
  //      같으면 저장 시각만 갱신(다시 안 본다) · 다르면 새 값으로(두 공급사가 같을 때) · 두 공급사가 서로 다르면 기록을 지운다.
  let settledChecks = 0;
  for (const c of cands) {
    const cur = recOf(c);
    const a = cur.actual;
    if (!a || computedNow.has(recordMapKey(c.ticker, c.date))) continue;
    const settleAt = (reactionFinalAt(a.reactDate) ?? 0) + SETTLE_MS;
    if (!(a.at < settleAt && now >= settleAt) || settledChecks >= MAX_ACTUALS_PER_RUN) continue;
    settledChecks++;
    try {
      const main = await bars(c.ticker, addDaysYmd(a.baseDate, -1), a.reactDate);
      const b = main.find((x) => x.date === a.baseDate), r = main.find((x) => x.date === a.reactDate);
      if (!b || !r) { skip(c, 'settle:bar_missing'); continue; }
      if (Math.abs(b.close - a.baseClose) < 0.0051 && Math.abs(r.close - a.reactClose) < 0.0051) {
        touchActual(c, { ...cur, actual: { ...a, at: now }, at: now });
        report.rechecked.push(`${c.ticker}|${c.date}:settled-same`);
        continue;
      }
      const pct = pctChange(b.close, r.close);
      let check: ActualMove['check'] = null;
      let vendorsDisagree = false;
      try {
        const other = await fmp(c.ticker, a.baseDate, a.reactDate);
        const ob = other.find((x) => x.date === a.baseDate), or = other.find((x) => x.date === a.reactDate);
        if (ob && or) { if (closesAgree(b.close, ob.close) && closesAgree(r.close, or.close)) check = 'fmp'; else vendorsDisagree = true; }
      } catch { /* FMP 불가 — 단독 */ }
      if (pct == null || Math.abs(pct) > MAX_PLAUSIBLE_MOVE_PCT || vendorsDisagree) {
        console.warn(`[EarningsActuals] settle_conflict ${c.ticker} ${c.date}: stored ${a.baseClose}→${a.reactClose} now intrinio ${b.close}→${r.close} — 기록을 지운다`);
        touchActual(c, { ...cur, actual: null, at: now });
        report.rechecked.push(`${c.ticker}|${c.date}:settle-conflict-dropped`);
        continue;
      }
      console.warn(`[EarningsActuals] settle_update ${c.ticker} ${c.date}: ${a.baseClose}→${a.reactClose} (${a.pct}%) → ${b.close}→${r.close} (${pct}%)`);
      touchActual(c, { ...cur, actual: { ...a, pct, baseClose: b.close, reactClose: r.close, check, at: now }, at: now });
      report.rechecked.push(`${c.ticker}|${c.date}:settled-updated(${a.pct}→${pct})`);
    } catch (e: any) {
      skip(c, `settle:error(${String(e?.message || e).slice(0, 40)})`);
    }
  }

  // ③ 대조 보강 — Intrinio 단독(check null)으로 저장된 «최근» 기록을 FMP 로 다시 대조한다.
  //    일치하면 «FMP 대조»로 올리고, 두 공급사가 다르면 그 기록을 지운다(대조 못 한 값은 화면에 남겨도 되지만, 독립 공급사가 «다르다»고 하면 남기지 않는다).
  let rechecked = 0;
  for (const c of cands) {
    const cur = recOf(c);
    const a = cur.actual;
    if (!a || a.check || computedNow.has(recordMapKey(c.ticker, c.date))) continue;   // 방금 계산하며 이미 FMP 를 본 종목은 건너뛴다
    if (now - a.at > RECHECK_WINDOW_MS || rechecked >= MAX_ACTUALS_PER_RUN) continue;
    rechecked++;
    try {
      const other = await fmp(c.ticker, a.baseDate, a.reactDate);
      const ob = other.find((x) => x.date === a.baseDate), or = other.find((x) => x.date === a.reactDate);
      if (!ob || !or) { skip(c, 'recheck:fmp_bar_missing'); continue; }
      if (closesAgree(a.baseClose, ob.close) && closesAgree(a.reactClose, or.close)) {
        touchActual(c, { ...cur, actual: { ...a, check: 'fmp' }, at: now });
        report.rechecked.push(`${c.ticker}|${c.date}:fmp`);
      } else {
        console.warn(`[EarningsActuals] recheck_mismatch ${c.ticker} ${c.date}: intrinio ${a.baseClose}→${a.reactClose} fmp ${ob.close}→${or.close} — 기록을 지운다`);
        touchActual(c, { ...cur, actual: null, at: now });
        report.rechecked.push(`${c.ticker}|${c.date}:mismatch-dropped`);
      }
    } catch (e: any) {
      skip(c, `recheck:fmp_unavailable(${String(e?.message || e).slice(0, 40)})`);
    }
  }

  // ②③ 결과를 먼저 저장한다 — 아래 expected 조회가 actual 저장을 늦추지 않게(관문 10300933·10300934).
  const failedKeys = new Set<string>();
  const flush = async (recsToSave: ActualsRecord[], touched: ReadonlySet<string>) => {
    if (opts.dryRun) return;
    for (const rec of recsToSave) {
      const key = recordMapKey(rec.ticker, rec.date);
      const r = await saveMerged(rec, touched.has(key));
      if (r === 'ok') continue;
      // 저장 안 된(또는 기존 expected 를 지킨) 건은 보고에서 «저장»으로 세지 않는다
      report.expectedSaved = report.expectedSaved.filter((x) => !x.startsWith(`${key}:`));
      if (r === 'kept_expected') continue;
      failedKeys.add(key);
      report.actualsSaved = report.actualsSaved.filter((x) => !x.startsWith(`${key}:`));
      report.rechecked = report.rechecked.filter((x) => !x.startsWith(`${key}:`));
      report.skipped.push({ key, reason: r });
    }
  };
  await flush([...dirty.values()], actualTouched);

  // ① 예상 변동폭 — 아직 비어 있는 기록만 · 기준 세션(AMC 발표일 / BMO 전 거래일)의 마감 관측만
  //    actual 저장 뒤에 돈다. 관측 읽기·직접 조회는 회차 시작 40초 안에서만(크론 maxDuration 60초).
  const expectedDirty = new Map<string, ActualsRecord>();
  const readObs = opts.deps?.readObservation ?? readEarningsObservation;
  const lastClosed = etLastClosedSessionDate(now);
  const pre = cands.filter((c) => {
    if (recOf(c).expected) return false;                                     // 한 번 저장된 값은 덮지 않는다
    if (failedKeys.has(recordMapKey(c.ticker, c.date))) { skip(c, 'expected:record_write_failed'); return false; }
    const rs = reactionSessions(c.date, c.hour);
    if (!rs) return false;
    if (lastClosed < rs.base) { skip(c, 'expected:base_session_open'); return false; }   // 기준 세션 마감 전 — 아직 정본이 없다
    return true;
  });
  if (pre.length && lock !== 'ok') pre.forEach((c) => skip(c, 'expected:run_lock_unavailable'));
  else if (pre.length && Date.now() >= runStart + EXPECTED_PROBE_RUN_CAP_MS) pre.forEach((c) => skip(c, 'expected:run_time'));
  else if (pre.length) {
    const probeDeadline = Math.min(Date.now() + EXPECTED_PROBE_BUDGET_MS, runStart + EXPECTED_PROBE_RUN_CAP_MS);
    let probes = 0, backfills = 0;
    const backfill = opts.deps ? opts.deps.backfillExpected : backfillExpectedFromEodChain;
    const stored = await Promise.all(pre.map((c) => readObs({ ticker: c.ticker, date: c.date, hour: hourOf(c)! }, false, probeDeadline).catch(() => null)));
    // 직접 조회 상한(회차당 6)이 같은 앞 종목에만 쓰이지 않게 시작 위치를 30분마다 돌린다(발표 많은 날의 굶주림 방지).
    const start = Math.floor(now / 1_800_000) % pre.length;
    for (let j = 0; j < pre.length; j++) {
      const i = (start + j) % pre.length;
      const c = pre[i];
      const rs = reactionSessions(c.date, c.hour)!;
      let im = stored[i];
      // 저장된 관측이 기준 세션이 아니면(공급사 EOD 지연) 반응일 정규장 마감 전까지 직접 조회한다 — 그 뒤엔 첫 만기가 지나 다른 만기를 고를 수 있다.
      if (im?.session !== rs.base && lastClosed < rs.react && probes < MAX_EXPECTED_PROBES_PER_RUN && Date.now() < probeDeadline) {
        probes++;
        im = (await readObs({ ticker: c.ticker, date: c.date, hour: hourOf(c)! }, true, probeDeadline).catch(() => null)) ?? im;
      }
      // 발표가 끝난 뒤 확인 목록에 들어온 종목 — 발표 전 관측이 없으므로 그 세션의 EOD 체인을 날짜로 지정해 같은 정의로 다시 계산한다.
      if (backfill && im?.session !== rs.base && lastClosed >= rs.react && backfills < MAX_EXPECTED_BACKFILLS_PER_RUN && Date.now() < probeDeadline) {
        backfills++;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const got = await Promise.race([
          backfill({ ticker: c.ticker, date: c.date, hour: hourOf(c)! })
            .catch((e: any) => ({ snap: undefined, why: `error(${String(e?.message || e).slice(0, 40)})` })),
          new Promise<{ snap: undefined; why: string }>((res) => { timer = setTimeout(() => res({ snap: undefined, why: 'timeout' }), EXPECTED_BACKFILL_TIMEOUT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (got.snap) {
          expectedDirty.set(recordMapKey(c.ticker, c.date), { ...recOf(c), expected: got.snap, at: now });
          report.expectedSaved.push(`${recordMapKey(c.ticker, c.date)}:${got.snap.pct}`);
        } else skip(c, `expected:backfill_${got.why}`);
        continue;
      }
      if (!im || !(Number(im.impliedMovePct) > 0)) { skip(c, `expected:${im?.reason ?? 'no_observation'}`); continue; }
      if (im.basis !== 'eod') { skip(c, `expected:basis_${im.basis ?? 'unknown'}`); continue; }
      if (im.session !== rs.base) { skip(c, `expected:session_${im.session ?? 'unknown'}_not_${rs.base}`); continue; }
      if (!im.expiry || !(c.hour === 'bmo' ? im.expiry >= c.date : im.expiry > c.date)) { skip(c, `expected:expiry_${im.expiry ?? 'unknown'}`); continue; }
      const cur = recOf(c);
      const snap: ExpectedSnap = {
        pct: im.impliedMovePct!, expiry: im.expiry, session: im.session!, basis: im.basis,
        method: im.method ?? null,
        ...(im.straddlePct !== undefined ? { straddlePct: im.straddlePct } : {}),
        strike: im.strike, straddle: im.straddle, spot: im.spot, capturedAt: now, src: 'page',
      };
      expectedDirty.set(recordMapKey(c.ticker, c.date), { ...cur, expected: snap, at: now });
      report.expectedSaved.push(`${c.ticker}|${c.date}:${snap.pct}`);
    }
  }

  // expected 만 더한 기록 — 방금 저장한 actual 은 저장본 그대로 둔다(touched 없음)
  await flush([...expectedDirty.values()], new Set());
  return report;
}

/** 포인터 동기화가 한 번에 보는 지난 발표 수 · 한 회차 최대 쓰기 수 */
const LATEST_SYNC_MAX_ENTRIES = 300;
const LATEST_SYNC_MAX_WRITES = 60;

/**
 * ★11/5 종목별 «가장 최근 완성 기록» 포인터(actualsLatestKey) 맞추기 — 크론 전용(쓰기 잠금을 얻은 회차만, route 가 부른다).
 *   확인 목록의 지난 발표(오늘 ET 이전) 기록을 mget 한 번으로 읽고, 성적표가 받아 주는 완성 기록(scorecardPairOf)이면
 *   포인터를 그 날짜로 앞으로만 옮긴다(이미 같거나 더 최근이면 쓰지 않는다). 이미 저장된 기록(10/14~)도 첫 회차에 채워진다.
 *   읽기 2번(mget 기록·mget 포인터) + 쓸 후보만 엄격 확인 읽기 · 벤더 호출 0 · 실패는 조용히(다음 회차가 다시 본다).
 *   포인터는 기록이 완성된 그 회차(같은 크론 직후)에 앞으로 옮겨지고 TTL 이 없다 — 나중에 확인 목록의 그 줄이 다음 분기 날짜로 바뀌어도
 *   포인터는 남는다(10/8 이후 목록에서 빠진 줄 0 — git 이력 확인 11/5, 첫 회차가 기존 기록 전부를 채운다).
 */
export async function syncActualsLatestPointers(opts: {
  nowMs?: number; list?: readonly ConfirmedEarnings[];
  /** 이 시각(ms, Date.now 기준)이 지나면 새 읽기·쓰기를 시작하지 않는다(크론 함수 상한 보호 — 남은 건은 다음 회차) */
  deadlineMs?: number;
  deps?: {
    mget?: (keys: string[]) => Promise<unknown[]>;
    /** 쓰기 전 확인 읽기 — ok=false(저장소 장애)면 쓰지 않는다(빈 값으로 오인해 최신 포인터를 옛 날짜로 덮지 않게, 관문 11050234 ②) */
    getStrict?: (key: string) => Promise<{ ok: boolean; value: unknown }>;
    set?: (key: string, value: { date: string }) => Promise<boolean>;
    /** [T56b] Upstash 사본 — 시험 주입용(기본: 설정돼 있을 때만 실제 사본) */
    mirror?: boolean;
    repair?: (rows: Array<{ key: string; value: unknown }>) => Promise<{ checked: number; repaired: string[] }>;
  };
} = {}): Promise<{ checked: number; written: string[]; mirrorRepaired?: number }> {
  const now = opts.nowMs ?? Date.now();
  const today = etDateOf(now);
  const mget = opts.deps?.mget ?? ((keys: string[]) => mgetFromCache<unknown>(keys));
  const set = opts.deps?.set ?? ((key: string, value: { date: string }) => setAuthoritativeCache(key, value));
  const getStrict = opts.deps?.getStrict ?? ((key: string) => getAuthoritativeCache<unknown>(key));
  const mirrorOn = opts.deps?.mirror ?? actualsMirrorConfigured();
  const repair = opts.deps?.repair ?? ((rows: Array<{ key: string; value: unknown }>) => repairActualsMirror(rows, 40, opts.deadlineMs));
  const timeUp = () => opts.deadlineMs != null && Date.now() >= opts.deadlineMs;
  // 지난 발표 전부(최근 순) — 종목마다 «가장 최근의 완성 기록»을 고른다(최근 발표가 미완성이어도 그 이전 완성 기록을 놓치지 않게, 관문 11050231 ①)
  const entries = (opts.list ?? CONFIRMED_EARNINGS)
    .filter((c) => hourOf(c) && c.date < today)
    .map((c) => ({ ...c, ticker: c.ticker.toUpperCase() }))
    .filter((c, i, all) => all.findIndex((x) => x.ticker === c.ticker && x.date === c.date) === i)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, LATEST_SYNC_MAX_ENTRIES);
  // [T56b] 사본 맞추기 대상 — 포인터용 최근 300개 밖의 지난 발표도(확인 목록 전체 · 지금 117줄) 넣는다(관문 11052033 ③)
  const olderPast = (opts.list ?? CONFIRMED_EARNINGS)
    .filter((c) => hourOf(c) && c.date < today)
    .map((c) => ({ ...c, ticker: c.ticker.toUpperCase() }))
    .filter((c, i, all) => all.findIndex((x) => x.ticker === c.ticker && x.date === c.date) === i)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(LATEST_SYNC_MAX_ENTRIES, LATEST_SYNC_MAX_ENTRIES + 500);
  // [T56b] 사본 맞추기 대상에 크론 창의 발표 전 기록(오늘~+5일)도 넣는다 — 발표 전에만 잡을 수 있는 expected 의 사본 누락도 메우게(관문 11052003 ④)
  const upcoming = (opts.list ?? CONFIRMED_EARNINGS)
    .filter((c) => hourOf(c) && c.date >= today && c.date <= addDaysYmd(today, LOOKAHEAD_DAYS))
    .map((c) => ({ ...c, ticker: c.ticker.toUpperCase() }))
    .filter((c, i, all) => all.findIndex((x) => x.ticker === c.ticker && x.date === c.date) === i);
  const out: { checked: number; written: string[]; mirrorRepaired?: number } = { checked: entries.length, written: [] as string[] };
  if (!entries.length && !(mirrorOn && upcoming.length)) return out;
  const touchedPtr = new Set<string>();
  const writtenPtr = new Map<string, string>();
  let recs: unknown[] = [];
  let upRecs: unknown[] = [];
  let done: ConfirmedEarnings[] = [];
  let ptrs: unknown[] = [];
  try {
    if (entries.length) recs = await mget(entries.map((c) => actualsKey(c.ticker, c.date)));
    const best = new Map<string, ConfirmedEarnings>();
    entries.forEach((c, i) => {
      if (best.has(c.ticker)) return;   // 최근 순이라 처음 고른 완성 기록이 가장 최근
      const row = scorecardPairOf(recs[i], now)?.row;
      if (row && row.ticker === c.ticker && row.date === c.date) best.set(c.ticker, c);
    });
    done = [...best.values()];
    if (done.length && !timeUp()) ptrs = await mget(done.map((c) => actualsLatestKey(c.ticker)));
    let confirms = 0;
    for (let i = 0; i < ptrs.length && confirms < LATEST_SYNC_MAX_WRITES && !timeUp(); i++) {
      const c = done[i];
      const cur = parseLatestPointer(ptrs[i]);
      if (cur && cur >= c.date) continue;   // 묶음 읽기에서 이미 같거나 최신 — 평상시엔 여기서 끝(추가 읽기 0)
      // 묶음 읽기는 장애를 빈 값으로 돌려줄 수 있다 — 쓰기 직전 같은 저장소(EC2)를 엄격히 다시 읽어, 읽기에 성공했고 더 옛 값일 때만 쓴다
      confirms++;
      const strict = await getStrict(actualsLatestKey(c.ticker)).catch(() => ({ ok: false, value: null }));
      if (!strict.ok) continue;
      const stored = parseLatestPointer(strict.value);
      if (stored && stored >= c.date) continue;
      if (timeUp()) break;
      touchedPtr.add(c.ticker);   // 이 회차가 쓰려 한 포인터 — 아래 사본 맞추기가 쓰기 전 값(ptrs)으로 사본을 되돌리지 않게(관문 11052003 ①)
      if (await set(actualsLatestKey(c.ticker), { date: c.date }).catch(() => false)) { out.written.push(`${c.ticker.toUpperCase()}|${c.date}`); writtenPtr.set(c.ticker, c.date); }
    }
  } catch { /* 다음 회차가 다시 본다 */ }
  // [T56b] 사본(Upstash 백업) — 크론의 EC2 쓰기(채우기·포인터)는 main 그대로이고, 사본 일은 «여기서만» 한다(포인터 처리가 끝난 뒤·마감 2초 전까지).
  //   이번 회차가 읽은 기록·포인터와 사본을 MGET 1회로 비교해 빠진·다른 것만 조건부로 쓴다(더 새 사본은 덮지 않는다).
  //   같은 크론 회차가 앞에서 쓴 기록도 이 회차의 기록 읽기(mget)가 담고 있어 곧바로 사본이 된다.
  if (mirrorOn && !timeUp()) {
    // 발표 전 기록 읽기는 포인터 처리 «뒤»에만 — 포인터 경로는 main 과 같은 읽기만 한다(관문 11052020)
    const extra = [...upcoming, ...olderPast];
    if (extra.length) upRecs = await mget(extra.map((c) => actualsKey(c.ticker, c.date))).catch(() => [] as unknown[]);
    const rows = [
      ...entries.map((c, i) => ({ key: actualsKey(c.ticker, c.date), value: recs[i] })),
      ...extra.map((c, i) => ({ key: actualsKey(c.ticker, c.date), value: upRecs[i] })),
      // 이 회차가 EC2 에 쓴 포인터는 쓴 값으로, 쓰려다 실패한 포인터는 건너뛴다(쓰기 전 값으로 사본을 되돌리지 않게)
      ...done.map((c, i) => ({ key: actualsLatestKey(c.ticker), value: writtenPtr.has(c.ticker) ? { date: writtenPtr.get(c.ticker)! } : touchedPtr.has(c.ticker) ? null : ptrs[i] })),
    ].filter((r) => r.value != null);
    const rep = await repair(rows).catch(() => ({ checked: 0, repaired: [] as string[] }));
    out.mirrorRepaired = rep.repaired.length;
  }
  return out;
}

/**
 * [T56b] 사본 값 중 «되살려도 되는» 모양 — 사본은 EC2 보다 한 쓰기 뒤처질 수 있다(사본 맞추기 전 EC2 유실).
 *   크론이 나중에 «지울 수 있는» actual 은 되살리지 않는다(관문 11052030): ① Intrinio 단독(check null — 4일 재대조 대상)
 *   ② 정착 전 저장(at < 반응일 확정 + 2시간 — 정착 재확인 대상). 두 공급사 대조·정착을 마친 actual 은 크론이 다시 바꾸지 않는다.
 *   그런 actual 은 비우고(expected 는 그대로) 되살린다 — 창 안이면 크론이 다시 계산한다. 포인터는 그대로. 모양이 틀리면 null.
 */
export function restorableValue(key: string, value: unknown, nowMs: number): unknown {
  if (key.startsWith(`${ACTUALS_KEY_PREFIX}:latest:`)) return parseLatestPointer(value) ? value : null;
  const rec = parseRecord(value);
  if (!rec || actualsKey(rec.ticker, rec.date) !== key) return null;
  const a = rec.actual;
  const settledAt = a ? (reactionFinalAt(a.reactDate) ?? Infinity) + ACTUAL_SETTLE_MS : Infinity;
  const finalActual = !!a && a.check === 'fmp' && a.at >= settledAt && nowMs >= settledAt;
  if (!a || finalActual) return value;
  // at 을 복구 시각으로 — 사본 맞추기가 «actual 을 비운» 이 값을 사본에도 반영하게(같은 at 이면 칸을 비우는 쓰기는 거절된다)
  return { ...(value as Record<string, unknown>), actual: null, at: nowMs };
}

/**
 * [T56b] 사본에서 EC2 되살리기 — 사고 대응 전용(스크립트 scripts/restore-actuals-from-mirror.ts, 페이지·크론은 부르지 않는다).
 *   Upstash 사본의 earnings:actuals:v1:* 중 «EC2 엄격 읽기가 성공했고 값이 없는» 키만 같은 값으로 EC2 에 쓴다(TTL 없음).
 *   EC2 에 값이 있는 키는 절대 건드리지 않는다 · EC2 를 읽지 못한 키는 쓰지 않는다 · dryRun 이면 쓰기 0.
 *   11/3·11/4·11/5 처럼 기록이 사라졌을 때 공급사 재계산(수 시간) 대신 한 번에 되돌린다. 되돌린 뒤 크론의 재대조가 평소대로 돈다.
 */
export async function restoreActualsFromMirror(opts: {
  dryRun?: boolean;
  deps?: {
    list?: () => Promise<Array<{ key: string; value: unknown }>>;
    getStrict?: (key: string) => Promise<{ ok: boolean; value: unknown }>;
    set?: (key: string, value: unknown) => Promise<boolean>;
    runLock?: RunLock;
  };
} = {}): Promise<{ locked: boolean; mirror: number; present: number; restored: string[]; skipped: string[]; readFailed: string[]; writeFailed: string[] }> {
  const list = opts.deps?.list ?? (() => listActualsMirror());
  const getStrict = opts.deps?.getStrict ?? ((key: string) => getAuthoritativeCache<unknown>(key));
  const set = opts.deps?.set ?? ((key: string, value: unknown) => setAuthoritativeCache(key, value));
  const rows = (await list()).filter((r) => r.key.startsWith(`${ACTUALS_KEY_PREFIX}:`) && r.key !== `${ACTUALS_KEY_PREFIX}:run-lock` && r.value != null);
  const out = { locked: false, mirror: rows.length, present: 0, restored: [] as string[], skipped: [] as string[], readFailed: [] as string[], writeFailed: [] as string[] };
  // 쓰기는 크론과 같은 쓰기 잠금(90초) 안에서만 — 잠금을 쥔 동안 크론 회차는 «run_locked»로 쉬므로, «없음 확인 → 쓰기» 사이에
  //   크론이 같은 키에 새 값을 써 그 값을 사본이 덮는 일이 없다(관문 11052026 ②). 잠금을 못 얻으면 아무것도 쓰지 않는다.
  if (!opts.dryRun) {
    const lock = await (opts.deps?.runLock ?? acquireActualsRunLock)().catch(() => 'unavailable' as const);
    if (lock !== 'ok') { out.locked = true; return out; }
  }
  const lockUntil = Date.now() + (ACTUALS_RUN_LOCK_SEC - 15) * 1000;
  for (const r of rows) {
    const cur = await getStrict(r.key).catch(() => ({ ok: false, value: null }));
    if (!cur.ok) { out.readFailed.push(r.key); continue; }
    if (cur.value != null) { out.present++; continue; }
    const value = restorableValue(r.key, r.value, Date.now());
    if (value == null) { out.skipped.push(r.key); continue; }
    if (opts.dryRun) { out.restored.push(r.key); continue; }
    if (Date.now() >= lockUntil) { out.writeFailed.push(r.key); continue; }   // 잠금 시간 밖 — 다시 실행
    if (await set(r.key, value).catch(() => false)) out.restored.push(r.key); else out.writeFailed.push(r.key);
  }
  return out;
}

/** 수동 보강(스크립트 전용) — 예상 변동폭을 직접 넣는다. 이미 값이 있으면 건드리지 않는다(force 가 아니면). */
export async function seedExpected(
  c: { ticker: string; date: string; hour: ReportHour },
  snap: ExpectedSnap & { method: NonNullable<ExpectedSnap['method']> },
  opts: { force?: boolean } = {},
): Promise<'saved' | 'kept' | 'failed'> {
  const cur = (await readActualRecords([c])).get(recordMapKey(c.ticker, c.date));
  if (cur?.expected && !opts.force) return 'kept';
  const rec: ActualsRecord = cur ? { ...cur, expected: snap, at: Date.now() }
    : { v: 1, ticker: c.ticker.toUpperCase(), date: c.date, hour: c.hour, expected: snap, actual: null, at: Date.now() };
  return (await saveRecord(rec)) ? 'saved' : 'failed';
}
