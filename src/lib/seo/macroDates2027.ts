// 2027년 미국 연준 회의·물가·고용 발표 일정 — 공식 일정표를 옮긴 고정 목록(2026-12-26 확인). 공급사 호출 없음.
//   FOMC: federalreserve.gov/monetarypolicy/fomccalendars.htm (이틀째 = 성명 발표일, 1 = 경제전망 함께, 2 = 전략 회의라 금리 결정 없음 — 연준 2026-11-12 보도자료 monetary20261112a)
//   CPI·고용: bls.gov/schedule/news_release/cpi.htm · empsit.htm (모두 08:30 ET)
//   바뀌면 여기만 고친다. 2027년 12월에 2028년으로 갱신.
import { etDateOf } from '../marketCalendar';
import { localWhenText, longDate } from './earningsPage';

type Loc = 'ko' | 'en' | 'ja';
export const FOMC_2027 = [['2027-01-26', '2027-01-27', 0], ['2027-03-16', '2027-03-17', 1], ['2027-04-27', '2027-04-28', 0], ['2027-06-08', '2027-06-09', 1], ['2027-07-27', '2027-07-28', 0], ['2027-09-14', '2027-09-15', 1], ['2027-10-26', '2027-10-27', 2], ['2027-11-16', '2027-11-17', 1]] as const;
/** 발표일 — 순서대로 전년 12월분부터 11월분까지 */
export const CPI_2027 = ['2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10'] as const;
export const JOBS_2027 = ['2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03'] as const;

export interface MacroRow { key: string; label: string; date: string; when: string }
export interface MacroBlock { id: 'fomc' | 'cpi' | 'jobs'; h: string; rows: MacroRow[] }
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const refMonth = (i: number, l: Loc) => { const m = (i + 11) % 12; return { en: `${MON[m]} data`, ko: `${m + 1}월분`, ja: `${m + 1}月分` }[l]; };
const when = (date: string, etTime: string, l: Loc) => localWhenText({ date, hour: '', etTime }, l) ?? `${{ '14:00': '2:00 PM', '08:30': '8:30 AM', '16:00': '4:00 PM' }[etTime]} ET`;
const md = (ymd: string) => [Number(ymd.slice(5, 7)), Number(ymd.slice(8))] as const;
const span = (a: string, b: string, l: Loc) => {
  const [m, d] = md(a), [, e] = md(b);
  return { en: `${MON[m - 1]} ${d}–${e}`, ko: `${m}월 ${d}~${e}일`, ja: `${m}月${d}〜${e}日` }[l];
};
const PROJ = { en: ' + projections', ko: ' · 경제전망', ja: '・経済見通し' };
const STRATEGY = { en: 'Strategy meeting, no rate decision', ko: '전략 회의 · 금리 결정 없음', ja: '戦略会合・金利決定なし' };

export function macroBlocks(l: Loc): MacroBlock[] {
  const rel = (days: readonly string[]) => days.map((d, i) => ({ key: d, label: refMonth(i, l), date: longDate(d, l), when: when(d, '08:30', l) }));
  return [
    { id: 'fomc', h: { en: 'FOMC meetings and rate decisions, 2027', ko: '2027년 FOMC 회의와 금리 결정', ja: '2027年 FOMCと金利発表' }[l], rows: FOMC_2027.map(([a, b, p]) => ({ key: b, label: span(a, b, l) + (p === 1 ? PROJ[l] : ''), date: longDate(b, l), when: p === 2 ? STRATEGY[l] : when(b, '14:00', l) })) },
    { id: 'cpi', h: { en: 'CPI release dates, 2027', ko: '2027년 소비자물가지수(CPI) 발표일', ja: '2027年 消費者物価指数（CPI）発表日' }[l], rows: rel(CPI_2027) },
    { id: 'jobs', h: { en: 'Jobs report dates, 2027', ko: '2027년 고용보고서(비농업 고용) 발표일', ja: '2027年 雇用統計の発表日' }[l], rows: rel(JOBS_2027) },
  ];
}

// 2027년 월물 옵션 만기 — NYSE 2027 거래 달력(ICE_NYSE_2027_Yearly_Trading_Calendar.pdf, 12/22 기준)의 노란 칸을 옮김(2026-12-26 확인).
//   6월은 셋째 금요일(6/18)이 준틴스 대체 휴장이라 목요일. 분기월 넷 = 지수선물·지수옵션·개별주식옵션 동시 만기.
export const OPEX_2027 = ['2027-01-15', '2027-02-19', '2027-03-19', '2027-04-16', '2027-05-21', '2027-06-17', '2027-07-16', '2027-08-20', '2027-09-17', '2027-10-15', '2027-11-19', '2027-12-17'] as const;
export const WITCHING_2027: readonly string[] = ['2027-03-19', '2027-06-17', '2027-09-17', '2027-12-17'];
export function opexRows(l: Loc): MacroRow[] {
  const w = { en: ' · triple witching', ko: ' · 세 마녀의 날', ja: '・メジャーSQ' }[l];
  return OPEX_2027.map((d, i) => ({ key: d, label: ({ en: MON[i], ko: `${i + 1}월`, ja: `${i + 1}月` }[l]) + (WITCHING_2027.includes(d) ? w : ''), date: longDate(d, l), when: when(d, '16:00', l) }));
}

/** 다른 화면에서 이 일정으로 가는 문구 — 2027년 마지막 발표(12/10)가 지나면 사라진다 */
export function macroLink(l: Loc, now = Date.now()): string | null {
  if (etDateOf(now) > CPI_2027[CPI_2027.length - 1]) return null;
  return { en: '2027 FOMC, CPI and jobs report dates', ko: '2027년 FOMC·CPI·고용 발표 일정', ja: '2027年 FOMC・CPI・雇用統計の日程' }[l];
}

/** 옵션 만기일 화면으로 가는 문구 — 2027년 마지막 만기(12/17)가 지나면 사라진다 */
export function opexLink(l: Loc, now = Date.now()): string | null {
  if (etDateOf(now) > OPEX_2027[OPEX_2027.length - 1]) return null;
  return { en: '2027 options expiration and triple witching dates', ko: '2027년 옵션 만기일·세 마녀의 날', ja: '2027年 オプション満期日・メジャーSQ' }[l];
}
