// /feeds/market-hours/{ko|en|ja}.ics — 휴장일 구독 캘린더 (화면: /[locale]/market-hours)
import { publicBase } from '@/lib/net/publicBase';
import { etDateOf } from '@/lib/marketCalendar';
import { marketCalendarIcs } from '@/lib/seo/marketCalendarIcs';
import { MH_LOCALES, type MhLoc } from '@/lib/seo/marketHours';

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const l = (await params).file.replace(/\.ics$/, '') as MhLoc;
  if (!MH_LOCALES.includes(l)) return new Response('Not found', { status: 404 });
  // 지난 한 달은 남겨 둔다 — 막 지난 일정이 구독자 달력에서 바로 사라지지 않게
  return new Response(marketCalendarIcs(l, publicBase(), etDateOf(Date.now() - 30 * 86400_000)), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `inline; filename="us-market-${l}.ics"`, 'cache-control': 'public, s-maxage=21600, stale-while-revalidate=86400' },
  });
}
