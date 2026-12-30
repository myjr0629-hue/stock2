// 미국 은행·금융주 다음 실적 발표일 — 회사가 직접 공지한 날짜만(lib/earningsConfirmed · 공통 유니버스 밖은 lib/earningsCalendarOnly). 공급사 호출·추정일 없음. (2026-12-26 «bank earnings january 2027»)
import { CONFIRMED_EARNINGS } from '../earningsConfirmed';
import { CALENDAR_ONLY_EARNINGS } from '../earningsCalendarOnly';
import { etDateOf } from '../marketCalendar';
import { actualText, buildEarningsPageView, clock12, expectedText, localWhenText, longDate, md, nameWithTicker, type EarningsPageSnapshot } from './earningsPage';

type Loc = 'ko' | 'en' | 'ja';
const NOTICES = [...CONFIRMED_EARNINGS, ...CALENDAR_ONLY_EARNINGS];
export const BANKS = ['JPM', 'BAC', 'WFC', 'C', 'GS', 'MS', 'USB', 'PNC', 'TFC', 'COF', 'SCHW', 'BNY', 'STT', 'NTRS', 'MTB', 'FITB', 'HBAN', 'CFG', 'KEY', 'RF', 'SYF', 'AXP', 'V', 'MA', 'BLK'] as const;

export interface BankRow { ticker: string; name: string; date: string; when: string; etDate: string }
/** 발표가 아직 앞이거나 지난 7일 안인 것 가운데 회사별 가장 이른 날짜 — 날짜순 */
export function bankRows(loc: Loc, today: string): BankRow[] {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
  const out: BankRow[] = [];
  for (const ticker of BANKS) {
    const r = NOTICES.filter((x) => x.ticker === ticker && x.date >= from).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!r) continue;
    const et = r.etTime ? `${clock12(r.etTime, 'en')} ET` : r.hour === 'bmo' ? 'Before the open' : r.hour === 'amc' ? 'After the close' : 'Time not announced';
    const local = localWhenText(r, loc);
    const when = loc === 'en' ? et : local ?? { ko: '시각 미공지', ja: '時刻未発表' }[loc];
    out.push({ ticker, name: nameWithTicker(ticker, loc), date: longDate(r.date, loc), when, etDate: r.date });
  }
  const at = (t: string) => NOTICES.filter((x) => x.ticker === t && x.date >= from).map((x) => x.date).sort()[0];
  return out.sort((a, b) => at(a.ticker).localeCompare(at(b.ticker)) || BANKS.indexOf(a.ticker as never) - BANKS.indexOf(b.ticker as never));
}

const M = {
  en: { move: 'Options expect', last: 'Last report', legend: 'Options expect: the move priced for this report, up or down, refreshed about once a day. Last report: what options expected, then the actual closing move.' },
  ko: { move: '예상 변동폭', last: '지난 발표', legend: '예상 변동폭은 옵션 가격이 이번 발표에 반영한 위아래 폭이며 하루 한 번쯤 새로 읽습니다. 지난 발표는 그때의 예상 변동폭과 실제 종가 변동입니다.' },
  ja: { move: '予想変動幅', last: '前回の発表', legend: '予想変動幅は、今回の発表についてオプション価格が織り込む上下の幅で、1日に1回ほど更新します。前回の発表は、そのときの予想変動幅と実際の終値の動きです。' },
} as const;
export const bankMoveLegend = (loc: Loc) => M[loc].legend;
/** 은행별 «이번 발표 예상 변동폭 · 지난 발표 결과» 한 줄씩 — 종목 실적 화면과 같은 저장본. 없는 값은 줄을 만들지 않는다 */
export function bankMoves(loc: Loc, rows: readonly BankRow[], snap: EarningsPageSnapshot, nowMs: number): Record<string, string[]> {
  return Object.fromEntries(rows.map((r) => {
    const v = buildEarningsPageView(r.ticker, snap, nowMs), h = v.history[0];
    const move = v.next?.date === r.etDate && v.implied ? `${M[loc].move} ${expectedText(v.implied.pct)}` : null;
    const last = h ? `${M[loc].last}${loc === 'en' ? ` ${md(h.date, loc)}` : ''} ${expectedText(h.expectedPct)} → ${actualText(h.actualPct, h.expectedPct)}` : null;
    return [r.ticker, [move, last].filter((x): x is string => !!x)];
  }));
}

/** 실적 화면들에서 은행 발표일 표로 가는 문구 — 본문이 2027년 1월 기준이라 마지막 발표가 지나면(1/31) 사라진다 */
export function bankLink(l: Loc, now = Date.now()): string | null {
  if (etDateOf(now) > '2027-01-31') return null;
  return { en: 'US bank earnings dates, January 2027', ko: '2027년 1월 미국 은행주 실적 발표일', ja: '2027年1月 米国銀行株の決算日' }[l];
}
