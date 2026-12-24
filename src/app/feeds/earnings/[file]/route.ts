// /feeds/earnings/{ko|en|ja}.ics — 실적 발표 구독 캘린더 (화면: /[locale]/earnings, /[locale]/earnings-week)
import { publicBase } from '@/lib/net/publicBase';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import { EP_LOCALES } from '@/lib/seo/earningsPage';
import { earningsIcs } from '@/lib/seo/earningsIcs';
import { icsResponse } from '@/lib/seo/ics';
import type { Loc } from '@/lib/earningsWeek';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const l = (await params).file.replace(/\.ics$/, '') as Loc;
  if (!EP_LOCALES.includes(l)) return new Response('Not found', { status: 404 });
  const now = Date.now();
  const body = await readEarningsPageSnapshot(now).then((s) => earningsIcs(l, publicBase(), s, now)).catch(() => null);
  return body == null
    ? new Response('Temporarily unavailable', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '600' } })
    : icsResponse(body, `us-earnings-${l}.ics`, 3600);
}
