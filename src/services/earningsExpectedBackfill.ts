// ============================================================================
// 늦게 확인된 발표의 «발표 전 마지막 예상 변동폭» 되살리기 (2026-12-24)
//
// 왜: 확인 목록(lib/earningsConfirmed)에 발표가 끝난 뒤 들어온 종목은 발표 전 관측이 없어 채점표에서 영영 빠졌다.
//   scripts/earnings-actuals-seed-expected-1126.ts 가 하던 수동 보강과 같은 계산을 크론이 스스로 하게 한다.
// 정의(화면과 같음): 기준 세션(AMC 발표일 · BMO 직전 거래일)의 공급사 EOD 체인 · 발표 뒤 첫 만기 ·
//   현물에 가장 가까운 행사가의 마감 호가 중간값 콜+풋 ÷ 같은 날 종가. 기록에는 src:'eod-chain'.
// 체인·종가를 못 구하거나 체인 날짜가 기준 세션이 아니면 비워 둔다(추측 값 금지). 월물만 있는 종목은 정의가 달라 건너뛴다.
// ============================================================================
import { reactionSessions, type ExpectedSnap, type ReportHour } from '@/lib/earnings/earningsActuals';
import { atmStraddleImpliedMove, eodQuoteRows } from '@/lib/impliedMove';
import { expiryMethod } from '@/lib/earnings/eventMove';
import { addDaysYmd } from '@/lib/earningsWeek';
import { getDailyAggregates, getOptionChainSnapshotIntrinio, getOptionExpirationsEodIntrinio } from '@/services/intrinioClient';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export interface BackfillDeps {
  closeOn?: (ticker: string, day: string) => Promise<number | null>;
  expirations?: (ticker: string, after: string) => Promise<string[] | null>;
  chain?: (ticker: string, opts: { expiration: string; underlyingPrice: number; date: string }) => Promise<any>;
}
export type BackfillResult = { snap: ExpectedSnap; why?: undefined } | { snap?: undefined; why: string };
export type ExpectedBackfillFn = (c: { ticker: string; date: string; hour: ReportHour }) => Promise<BackfillResult>;

async function dailyCloseOn(ticker: string, day: string): Promise<number | null> {
  const agg = await getDailyAggregates(ticker, addDaysYmd(day, -4), day, { sort: 'asc', limit: 40 });
  const bar = (agg?.results || []).find((r: any) => new Date(Number(r.t)).toISOString().slice(0, 10) === day);
  const close = Number(bar?.c);
  return close > 0 ? close : null;
}

export async function backfillExpectedFromEodChain(
  c: { ticker: string; date: string; hour: ReportHour }, deps: BackfillDeps = {}, nowMs = Date.now(),
): Promise<BackfillResult> {
  const closeOn = deps.closeOn ?? dailyCloseOn;
  const expirations = deps.expirations ?? getOptionExpirationsEodIntrinio;
  const chain = deps.chain ?? getOptionChainSnapshotIntrinio;
  const base = reactionSessions(c.date, c.hour)?.base;
  if (!base) return { why: 'no_sessions' };
  const spot = await closeOn(c.ticker, base);
  if (!(spot && spot > 0)) return { why: 'no_base_close' };
  const listed = await expirations(c.ticker, addDaysYmd(base, -1));
  if (!listed) return { why: 'expirations_failed' };
  const expiries = [...new Set(listed.filter((e) => ISO.test(e)))].sort();
  const head = expiries.find((e) => (c.hour === 'bmo' ? e >= c.date : e > c.date));
  if (!head) return { why: 'no_post_expiry' };
  const method = expiryMethod(head) === 'weekly' ? 'weekly' as const
    : expiries.some((e) => expiryMethod(e) === 'weekly') ? 'monthly' as const : null;
  if (!method) return { why: 'monthly_only' };
  const resp = await chain(c.ticker, { expiration: head, underlyingPrice: spot, date: base });
  if (!resp || resp.partial || resp.vendorFailed || resp.expirationsMissing?.length || resp.expirationsTruncated?.length) return { why: 'chain_failed' };
  const rows = (resp.results || []).filter((r: any) => r?.details?.expiration_date === head);
  const dates = [...new Set(rows.map((r: any) => r?._intrinio?.date))];
  if (!rows.length) return { why: 'chain_empty' };
  if (dates.length !== 1 || dates[0] !== base) return { why: 'chain_date_mismatch' };
  // 살아 있는 만기는 기준 세션 마감 시점으로 본다(지금은 지난 만기라도 그 세션엔 살아 있었다)
  const im = atmStraddleImpliedMove(eodQuoteRows(rows), spot, { expiry: head, chainDate: base, nowMs: Date.parse(`${base}T20:30:00Z`) });
  if (!im || im.basis !== 'eod' || im.session !== base || !(im.pct > 0)) return { why: 'no_straddle' };
  return {
    snap: {
      pct: im.pct, method, straddlePct: im.pct, expiry: head, session: base, basis: 'eod',
      strike: im.strike, straddle: im.straddle, spot, capturedAt: nowMs, src: 'eod-chain',
    },
  };
}
