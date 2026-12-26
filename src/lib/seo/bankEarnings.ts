// 미국 은행·금융주 다음 실적 발표일 — 회사가 직접 공지한 날짜만(lib/earningsConfirmed · 공통 유니버스 밖은 lib/earningsCalendarOnly). 공급사 호출·추정일 없음. (2026-12-26 «bank earnings january 2027»)
import { CONFIRMED_EARNINGS } from '../earningsConfirmed';
import { CALENDAR_ONLY_EARNINGS } from '../earningsCalendarOnly';
import { etDateOf } from '../marketCalendar';
import { clock12, localWhenText, longDate, nameWithTicker } from './earningsPage';

type Loc = 'ko' | 'en' | 'ja';
const NOTICES = [...CONFIRMED_EARNINGS, ...CALENDAR_ONLY_EARNINGS];
export const BANKS = ['JPM', 'BAC', 'WFC', 'C', 'GS', 'MS', 'USB', 'PNC', 'TFC', 'COF', 'SCHW', 'BNY', 'STT', 'NTRS', 'MTB', 'FITB', 'HBAN', 'CFG', 'KEY', 'RF', 'SYF', 'AXP', 'V', 'MA', 'BLK'] as const;

export interface BankRow { ticker: string; name: string; date: string; when: string }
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
    out.push({ ticker, name: nameWithTicker(ticker, loc), date: longDate(r.date, loc), when });
  }
  const at = (t: string) => NOTICES.filter((x) => x.ticker === t && x.date >= from).map((x) => x.date).sort()[0];
  return out.sort((a, b) => at(a.ticker).localeCompare(at(b.ticker)) || BANKS.indexOf(a.ticker as never) - BANKS.indexOf(b.ticker as never));
}

/** 실적 화면들에서 은행 발표일 표로 가는 문구 — 본문이 2027년 1월 기준이라 마지막 발표가 지나면(1/31) 사라진다 */
export function bankLink(l: Loc, now = Date.now()): string | null {
  if (etDateOf(now) > '2027-01-31') return null;
  return { en: 'US bank earnings dates, January 2027', ko: '2027년 1월 미국 은행주 실적 발표일', ja: '2027年1月 米国銀行株の決算日' }[l];
}
