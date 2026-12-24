// 「미국 증시 휴장일」 구독 캘린더(.ics) — 휴장·조기 폐장·서머타임 전환. 달력 정본(marketCalendar)만 읽는 순수 함수. (2026-12-24)
// 규격: RFC 5545 — CRLF, 75옥텟 접기, 쉼표·세미콜론·역슬래시·줄바꿈 이스케이프. UID 는 날짜로 고정해 다시 받아도 겹치지 않는다.
import { clockText, dstDays, hoursRow, nameText, specialDays, type MhLoc } from './marketHours';
import { etWallTimeToMs } from '@/lib/marketSession';

const COPY: Record<MhLoc, { cal: string; closed: string; early: (t: string) => string; dstOn: string; dstOff: string; reg: (r: string) => string; closedNote: string; app: string }> = {
  en: { cal: 'US stock market holidays', closed: 'US market closed', early: (t) => `US market closes early, ${t} ET`, dstOn: 'US clocks go forward 1 hour', dstOff: 'US clocks go back 1 hour',
    reg: (r) => `Regular session: ${r} ET.`, closedNote: 'NYSE and Nasdaq are closed all day.', app: 'See why your stocks moved' },
  ko: { cal: '미국 증시 휴장일', closed: '미국 증시 휴장', early: (t) => `미국 증시 조기 폐장, 다음 날 ${t} 마감`, dstOn: '미국 서머타임 시작', dstOff: '미국 서머타임 종료',
    reg: (r) => `다음 거래일부터 정규장은 한국시간 ${r}입니다.`, closedNote: '미국 날짜 기준으로 뉴욕증권거래소와 나스닥이 하루 쉽니다.', app: '내 종목이 왜 움직였는지 보기' },
  ja: { cal: '米国株の休場日', closed: '米国株 休場', early: (t) => `米国株 短縮取引、翌日${t}に終了`, dstOn: '米国サマータイム開始', dstOff: '米国サマータイム終了',
    reg: (r) => `次の取引日から通常取引は日本時間${r}です。`, closedNote: '米国の日付で、ニューヨーク証券取引所とナスダックが終日休場です。', app: '保有銘柄が動いた理由を見る' },
};

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** 한 줄 75옥텟(UTF-8) 상한 — 글자 중간에서 자르지 않는다 */
export function foldLine(line: string): string {
  const out: string[] = []; let cur = '', size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 75) { out.push(cur); cur = ' '; size = 1; }
    cur += ch; size += n;
  }
  return [...out, cur].join('\r\n');
}

export const icsPath = (l: MhLoc) => `/feeds/market-hours/${l}.ics`;

export function marketCalendarIcs(l: MhLoc, base: string, from: string): string {
  const c = COPY[l], days = specialDays(from), link = `${c.app}: ${base}/app?from=cal_hours`;
  const next = (d: string) => new Date(Date.parse(d + 'T12:00:00Z') + 86400_000).toISOString().slice(0, 10);
  const rows = days.map((d) => {
    const close = clockText(etWallTimeToMs(d.date, 780), l);
    return { date: d.date, title: `${d.early ? c.early(close) : c.closed} (${nameText(d.name, l)})`, note: d.early ? '' : c.closedNote };
  });
  for (const y of new Set(days.map((d) => Number(d.date.slice(0, 4))))) {
    const { start, end } = dstDays(y);
    for (const [date, title] of [[start, c.dstOn], [end, c.dstOff]] as const) if (date >= from) rows.push({ date, title, note: c.reg(hoursRow(next(date), l).reg) });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const ymd = (d: string) => d.replace(/-/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SIGNUM HQ//Market hours//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(c.cal)}`, 'REFRESH-INTERVAL;VALUE=DURATION:P7D', 'X-PUBLISHED-TTL:P7D',
    ...rows.flatMap((r) => ['BEGIN:VEVENT', `UID:us-market-${r.date}@signumhq.com`, `DTSTAMP:${ymd(from)}T000000Z`,
      `DTSTART;VALUE=DATE:${ymd(r.date)}`, `DTEND;VALUE=DATE:${ymd(next(r.date))}`, `SUMMARY:${esc(r.title)}`,
      `DESCRIPTION:${esc([r.note, link].filter(Boolean).join('\n'))}`, `URL:${base}/${l}/market-hours`, 'TRANSP:TRANSPARENT', 'END:VEVENT']),
    'END:VCALENDAR'];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
