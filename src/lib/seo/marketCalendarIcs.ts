// 「미국 증시 휴장일」 구독 캘린더(.ics) — 휴장·조기 폐장·서머타임 전환. 달력 정본(marketCalendar)만 읽는 순수 함수. (2026-12-24)
import { clockText, dstDays, hoursRow, nameText, specialDays, type MhLoc } from './marketHours';
import { etWallTimeToMs } from '@/lib/marketSession';
import { buildIcs, nextDay } from './ics';

const COPY: Record<MhLoc, { cal: string; closed: string; early: (t: string) => string; dstOn: string; dstOff: string; reg: (r: string) => string; closedNote: string; app: string }> = {
  en: { cal: 'US stock market holidays', closed: 'US market closed', early: (t) => `US market closes early, ${t} ET`, dstOn: 'US clocks go forward 1 hour', dstOff: 'US clocks go back 1 hour',
    reg: (r) => `Regular session: ${r} ET.`, closedNote: 'NYSE and Nasdaq are closed all day.', app: 'See why your stocks moved' },
  ko: { cal: '미국 증시 휴장일', closed: '미국 증시 휴장', early: (t) => `미국 증시 조기 폐장, 다음 날 ${t} 마감`, dstOn: '미국 서머타임 시작', dstOff: '미국 서머타임 종료',
    reg: (r) => `다음 거래일부터 정규장은 한국시간 ${r}입니다.`, closedNote: '미국 날짜 기준으로 뉴욕증권거래소와 나스닥이 하루 쉽니다.', app: '내 종목이 왜 움직였는지 보기' },
  ja: { cal: '米国株の休場日', closed: '米国株 休場', early: (t) => `米国株 短縮取引、翌日${t}に終了`, dstOn: '米国サマータイム開始', dstOff: '米国サマータイム終了',
    reg: (r) => `次の取引日から通常取引は日本時間${r}です。`, closedNote: '米国の日付で、ニューヨーク証券取引所とナスダックが終日休場です。', app: '保有銘柄が動いた理由を見る' },
};

export const icsPath = (l: MhLoc) => `/feeds/market-hours/${l}.ics`;

export function marketCalendarIcs(l: MhLoc, base: string, from: string): string {
  const c = COPY[l], days = specialDays(from), link = `${c.app}: ${base}/app?from=cal_hours`;
  const rows = days.map((d) => {
    const close = clockText(etWallTimeToMs(d.date, 780), l);
    return { date: d.date, title: `${d.early ? c.early(close) : c.closed} (${nameText(d.name, l)})`, note: d.early ? '' : c.closedNote };
  });
  for (const y of new Set(days.map((d) => Number(d.date.slice(0, 4))))) {
    const { start, end } = dstDays(y);
    for (const [date, title] of [[start, c.dstOn], [end, c.dstOff]] as const) if (date >= from) rows.push({ date, title, note: c.reg(hoursRow(nextDay(date), l).reg) });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return buildIcs({ name: c.cal, stamp: from, refresh: 'P7D', days: rows.map((r) => ({
    uid: `us-market-${r.date}`, date: r.date, title: r.title, note: [r.note, link].filter(Boolean).join('\n'), url: `${base}/${l}/market-hours` })) });
}
