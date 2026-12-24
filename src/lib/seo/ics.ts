// 구독 캘린더(.ics) 만들기 — 휴장일·실적 일정이 함께 쓴다. RFC 5545: CRLF, 75옥텟 접기, 쉼표·세미콜론·역슬래시·줄바꿈 이스케이프.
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

/** 하루 종일 일정 하나. uid 는 다시 받아도 같은 값이어야 달력에서 겹치지 않는다. */
export type IcsDay = { uid: string; date: string; title: string; note: string; url: string };
export const nextDay = (d: string) => new Date(Date.parse(d + 'T12:00:00Z') + 86400_000).toISOString().slice(0, 10);

export function buildIcs(o: { name: string; stamp: string; refresh: 'P1D' | 'P7D'; days: IcsDay[] }): string {
  const ymd = (d: string) => d.replace(/-/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SIGNUM HQ//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(o.name)}`, `REFRESH-INTERVAL;VALUE=DURATION:${o.refresh}`, `X-PUBLISHED-TTL:${o.refresh}`,
    ...o.days.flatMap((r) => ['BEGIN:VEVENT', `UID:${r.uid}@signumhq.com`, `DTSTAMP:${ymd(o.stamp)}T000000Z`,
      `DTSTART;VALUE=DATE:${ymd(r.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(r.date))}`, `SUMMARY:${esc(r.title)}`,
      `DESCRIPTION:${esc(r.note)}`, `URL:${r.url}`, 'TRANSP:TRANSPARENT', 'END:VEVENT']),
    'END:VCALENDAR'].map(foldLine).join('\r\n') + '\r\n';
}
export const icsResponse = (body: string, file: string, maxAge: number) => new Response(body, {
  headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `inline; filename="${file}"`, 'cache-control': `public, s-maxage=${maxAge}, stale-while-revalidate=86400` },
});
