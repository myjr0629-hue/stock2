// ============================================================================
// 종목 실적 화면의 «지난 실적 N번의 주가 반응» 표 (2026-12-27)
//   왜: 검색에서 경쟁하는 화면은 지난 8번을 보여 주는데 우리 채점표는 기록을 시작한 뒤 1회뿐이었다.
//   자료: scripts/build-earnings-history.py — 발표일은 SEC 8-K(Item 2.02) 접수 시각, 변동은 정규장 종가. 뒤에 새로 채점된 회차는 채점표에서 이어 붙인다.
//   마지막 회차가 오래되면(다음 분기 발표가 빠졌을 수 있다) 표를 그리지 않는다. 분기마다 위 스크립트를 다시 돌린다.
// ============================================================================
import raw from '@/data/earningsHistory.json';
import type { ScorecardRow } from '@/lib/earnings/earningsScorecard';
import { daysBetweenYmd, etDateOf } from '@/lib/marketCalendar';
import { isReactionFinal, reactionSessions } from '@/lib/earnings/earningsActuals';
import type { Loc } from '@/lib/earningsWeek';

export type PastReport = { date: string; hour: 'bmo' | 'amc'; pct: number };
type Row = [string, string, number];
/**
 * 스크립트가 못 읽는 종목을 손으로 대조한 값(2026-12-29) — 새 채점 회차는 여기에도 이어 붙는다.
 *   TSM·ASML: 8-K 를 내지 않는 외국 회사 → 6-K 접수일. C: 아침 8시 발표 뒤 공시가 개장 뒤에 접수된다. SPCX: 상장 뒤 두 번뿐.
 */
const MANUAL: Record<string, Row[]> = {
  TSM: [['2026-10-15', 'bmo', -1.8], ['2026-07-16', 'bmo', -2.32], ['2026-04-16', 'bmo', -3.13], ['2026-01-15', 'bmo', 4.44], ['2025-10-16', 'bmo', -1.6], ['2025-07-17', 'bmo', 3.38], ['2025-04-17', 'bmo', 0.05], ['2025-01-16', 'bmo', 3.86]],
  ASML: [['2026-10-14', 'bmo', -3.94], ['2026-07-15', 'bmo', 2.23], ['2026-04-15', 'bmo', -2.41], ['2026-01-28', 'bmo', -2.18], ['2025-10-15', 'bmo', 2.71], ['2025-07-16', 'bmo', -8.33], ['2025-04-16', 'bmo', -7.06], ['2025-01-29', 'bmo', 4.29]],
  C: [['2026-10-13', 'bmo', -5.6], ['2026-07-14', 'bmo', -5.29], ['2026-04-14', 'bmo', 2.61], ['2026-01-14', 'bmo', -3.34], ['2025-10-14', 'bmo', 3.89], ['2025-07-15', 'bmo', 3.68], ['2025-04-15', 'bmo', 1.76], ['2025-01-15', 'bmo', 6.49]],
  SPCX: [['2026-10-20', 'amc', 7.79], ['2026-08-04', 'amc', -13.61]],
};
/** 상장한 지 얼마 안 돼 4번이 안 되는 종목 — 상장 뒤 발표가 모두 들어 있을 때만 적는다 */
const NEW_LISTED = new Set(['SPCX']);
const DATA = { ...(raw as unknown as Record<string, Row[]>), ...MANUAL };
const MAX_AGE_DAYS = 125;

export function pastReports(ticker: string, graded: readonly ScorecardRow[], nowMs: number): PastReport[] {
  const rows: PastReport[] = (DATA[ticker] ?? []).map(([date, hour, pct]) => ({ date, hour: hour === 'bmo' ? 'bmo' : 'amc', pct }));
  if (!rows.length) return [];
  for (const g of graded) {
    if ((g.hour === 'bmo' || g.hour === 'amc') && g.date > rows[0]!.date) rows.push({ date: g.date, hour: g.hour, pct: g.actualPct });
  }
  // 반응한 정규장이 아직 끝나지 않은 회차는 뺀다
  const done = rows.filter((r) => { const x = reactionSessions(r.date, r.hour); return !!x && isReactionFinal(x.react, nowMs); })
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!done.length) return [];
  // «지난 N번»은 이어진 회차여야 한다 — 한 분기가 비면 거기서 끊는다
  const cut = done.findIndex((r, i) => i > 0 && (daysBetweenYmd(r.date, done[i - 1]!.date) ?? 999) > 130);
  const run = cut < 0 ? done : done.slice(0, cut);
  const age = daysBetweenYmd(done[0]!.date, etDateOf(nowMs));
  return age != null && age >= 0 && age <= MAX_AGE_DAYS && run.length >= (NEW_LISTED.has(ticker) ? 2 : 4) ? run.slice(0, 8) : [];
}

const abs1 = (n: number) => `${Math.abs(n).toFixed(1)}%`;
/** 부호 있는 변동 — 0.0 으로 반올림되면 부호를 붙이지 않는다 */
export const moveText = (n: number) => (Math.abs(n) < 0.05 ? '0.0%' : `${n > 0 ? '+' : '−'}${abs1(n)}`);

export function pastStats(rows: readonly PastReport[]) {
  const up = rows.filter((r) => r.pct >= 0.05).length, down = rows.filter((r) => r.pct <= -0.05).length;
  const avg = rows.reduce((s, r) => s + Math.abs(r.pct), 0) / rows.length;
  const max = rows.reduce((m, r) => (Math.abs(r.pct) > Math.abs(m.pct) ? r : m), rows[0]!);
  return { n: rows.length, up, down, avg: abs1(avg), max };
}
type Stats = ReturnType<typeof pastStats>;

export const PAST_COPY: Record<Loc, {
  title: (n: number) => string; col: [string, string, string]; hour: { bmo: string; amc: string };
  summary: (s: Stats, date: string) => string; note: string; faq: (name: string, s: Stats) => [string, string];
}> = {
  ko: {
    title: (n) => `지난 실적 ${n}번의 주가 반응`,
    col: ['발표일', '발표 시간', '종가 변동'],
    hour: { bmo: '장 시작 전', amc: '장 마감 후' },
    summary: (s, d) => `평균 ${s.avg} 움직였습니다. 오른 날 ${s.up}번, 내린 날 ${s.down}번. 가장 큰 변동은 ${d} 발표 뒤 ${moveText(s.max.pct)}입니다.`,
    note: '장 시작 전 발표는 그날, 장 마감 후 발표는 다음 거래일의 종가를 직전 거래일 종가와 비교했습니다. 발표일은 회사가 미국 증권거래위원회에 낸 공시 기준입니다. 과거 변동이 다음 변동을 알려 주지는 않습니다.',
    faq: (name, s) => [`${name} 주가는 실적 발표 뒤 보통 얼마나 움직였나요?`, `지난 ${s.n}번의 발표에서 하루 종가 변동은 평균 ${s.avg}였습니다. 오른 날이 ${s.up}번, 내린 날이 ${s.down}번입니다.`],
  },
  ja: {
    title: (n) => `過去${n}回の決算と株価の反応`,
    col: ['発表日', '発表時間', '終値の変動'],
    hour: { bmo: '取引開始前', amc: '取引終了後' },
    summary: (s, d) => `平均の変動は${s.avg}。上昇${s.up}回、下落${s.down}回。最大は${d}発表後の${moveText(s.max.pct)}です。`,
    note: '取引開始前の発表は当日、取引終了後の発表は翌取引日の終値を、直前の取引日の終値と比べています。発表日は会社が米証券取引委員会に提出した書類に基づきます。過去の変動は次の変動を示すものではありません。',
    faq: (name, s) => [`${name}の株価は決算発表後にどのくらい動きましたか？`, `過去${s.n}回の発表では、1日の終値の変動は平均${s.avg}でした。上昇は${s.up}回、下落は${s.down}回です。`],
  },
  en: {
    title: (n) => `Last ${n} earnings: how the stock moved`,
    col: ['Report date', 'Time', 'Close-to-close'],
    hour: { bmo: 'Before open', amc: 'After close' },
    summary: (s, d) => `Average move: ${s.avg}. Up ${s.up}, down ${s.down}. The largest was ${moveText(s.max.pct)} after the ${d} report.`,
    note: 'For reports before the open, the move is that day’s close; for reports after the close, it is the next trading day’s close, each against the prior close. Dates come from company filings with the SEC. Past moves do not predict the next one.',
    faq: (name, s) => [`How much does ${name} stock usually move after earnings?`, `Over the last ${s.n} reports, the average one-day close-to-close move was ${s.avg}. The stock rose ${s.up} time${s.up === 1 ? '' : 's'} and fell ${s.down} time${s.down === 1 ? '' : 's'}.`],
  },
};
