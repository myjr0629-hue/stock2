import { escapeXml, feedMinutes, rssResponse, whyItems } from '@/app/feeds/whyFeed';
import { toLoc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { WHY_COPY, whyFeedPath, whyPath } from '@/lib/seo/whyPage';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const l = toLoc(locale);
  if (l !== locale) return new Response(null, { status: 404 });
  const now = Date.now(), base = publicBase();
  const items = await whyItems(l, base, now, 'rss');
  return rssResponse(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
<title>SIGNUM HQ · ${escapeXml(WHY_COPY[l].hub)}</title>
<link>${escapeXml(base + whyPath(l))}</link>
<atom:link href="${escapeXml(base + whyFeedPath(l))}" rel="self" type="application/rss+xml"/>
<description>${escapeXml(WHY_COPY[l].intro)}</description>
<pubDate>${new Date(now).toUTCString()}</pubDate>
<language>${l}</language>
<ttl>${feedMinutes}</ttl>
${items}
</channel>
</rss>`);
}
