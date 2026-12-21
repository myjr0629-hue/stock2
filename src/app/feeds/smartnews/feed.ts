import { publicBase } from '@/lib/net/publicBase';
import {
  EARNINGS_PAGE_TICKERS, actualText, buildEarningsPageView, earningsPath, expectedText,
  mdName, nameWithTicker, weekWindows, type EarningsPageSnapshot,
} from '@/lib/seo/earningsPage';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';

type Locale = 'en' | 'ja';

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
}[c]!));

function weeklyItem(l: Locale, base: string, snap: EarningsPageSnapshot, now: number): string {
  const { thisWeek, nextWeek } = weekWindows(now);
  const views = EARNINGS_PAGE_TICKERS.map(t => buildEarningsPageView(t, snap, now));
  const grades = views.flatMap(v => v.history)
    .filter(r => r.date >= thisWeek[0] && r.date <= thisWeek[1])
    .sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));
  const upcoming = views.flatMap(({ next, implied }) =>
    snap.calendarOk && next && implied && next.date >= nextWeek[0] && next.date <= nextWeek[1]
      ? [{ ...next, pct: implied.pct }] : [])
    .sort((a, b) => a.date.localeCompare(b.date) || b.pct - a.pct || a.ticker.localeCompare(b.ticker));
  if (!grades.length && !upcoming.length) return '';

  const ja = l === 'ja';
  const range = ([start, end]: [string, string]) => `${mdName(start, l)}–${mdName(end, l)}`;
  const sections: string[] = [];
  const headings: string[] = [];
  // HTML은 CDATA에 넣는다. 각 문장은 HTML 텍스트로 딱 한 번만 이스케이프한다.
  const paragraph = (s: string) => `<p>${escapeXml(s)}</p>`;
  if (grades.length) {
    const outside = grades.filter(r => r.beyond).length;
    const result = grades.length === 1
      ? `the one stock with complete data moved ${outside ? 'outside' : 'within'}`
      : `${outside} of ${grades.length} stocks with complete data moved outside`;
    headings.push(ja ? '決算後の値動き' : 'Earnings scorecard');
    sections.push(paragraph(ja
      ? `${range(thisWeek)}（米東部時間）に決算を発表し、比較できた${grades.length}銘柄のうち、${outside}銘柄が予想変動幅を超えました。発表前のオプションが織り込んだ満期までの変動幅と、決算を挟む1営業日の終値の変化を比較します。`
      : `For U.S. earnings reported ${range(thisWeek)} (ET), ${result} the range implied by options. We compare the pre-report range through expiration with the change between regular-session closes one trading day apart.`));
    for (const r of grades) {
      const name = nameWithTicker(r.ticker, l);
      const actual = actualText(r.actualPct, r.expectedPct);
      const expected = expectedText(r.expectedPct);
      sections.push(paragraph(ja
        ? `${mdName(r.date, l)}発表の${name}は、予想${expected}に対して実際は${actual}で、予想範囲${r.beyond ? '外' : '内'}でした。`
        : `${name} moved ${actual} after its ${mdName(r.date, l)} report, ${r.beyond ? 'outside' : 'within'} the implied range of ${expected}.`));
    }
  }
  if (upcoming.length) {
    headings.push(ja ? '来週の予想変動幅' : grades.length ? 'next week’s implied moves' : 'Next week’s implied moves');
    sections.push(paragraph(ja
      ? `来週（${range(nextWeek)}、米東部時間）に決算発表を予定する米国株について、オプション価格が織り込む変動幅を示します。上昇か下落かを示すものではありません。`
      : `For U.S. companies due to report next week, ${range(nextWeek)} (ET), option prices imply the following moves. The ranges give no indication of direction.`));
    for (const r of upcoming) {
      const name = nameWithTicker(r.ticker, l);
      const date = mdName(r.date, l);
      const est = r.dateStatus !== 'confirmed';
      sections.push(paragraph(ja
        ? `${name}の発表予定日は${date}${est ? '（推定）' : ''}で、予想変動幅は${expectedText(r.pct)}です。`
        : `${name} is due to report on ${date}${est ? ' (estimated date)' : ''}. Options imply a move of ${expectedText(r.pct)}.`));
    }
  }

  const title = ja ? `米国株の${headings.join('と')}（${mdName(thisWeek[0], l)}の週）`
    : `${headings.join(' and ')} for U.S. stocks, week of ${mdName(thisWeek[0], l)}`;
  const image = escapeXml(`${base}/${l}/earnings-week/opengraph-image`);
  // 원문은 매주 같은 허브다. 재조회 시 GUID를 유지하고 발행 시각은 사용한 자료의 최신 시각으로 둔다.
  const timestamps = grades.map(r => Date.parse(r.basis.actualCalculatedAt));
  if (upcoming.length && snap.packAt) timestamps.push(snap.packAt);
  const published = Math.max(0, ...timestamps.filter(t => t <= now)) || Math.min(snap.at, now);
  return `<item>
<title>${escapeXml(title)}</title>
<link>${escapeXml(`${base}${earningsPath(l)}?from=smartnews_${l}`)}</link>
<guid isPermaLink="false">signumhq:earnings:${l}:${thisWeek[0]}</guid>
<pubDate>${new Date(published).toUTCString()}</pubDate>
<dc:creator>SIGNUM HQ</dc:creator>
<media:thumbnail url="${image}"/>
<content:encoded><![CDATA[<img src="${image}" alt="${ja ? '今週の米国決算' : 'U.S. earnings this week'}"/>${sections.join('')}]]></content:encoded>
</item>`;
}

export async function smartNewsResponse(l: Locale): Promise<Response> {
  const base = publicBase();
  const now = Date.now();
  const snap = await readEarningsPageSnapshot(now);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:snf="http://www.smartnews.be/snf">
<channel>
<title>SIGNUM HQ</title>
<link>${escapeXml(`${base}/${l}`)}</link>
<description>${l === 'ja' ? '米国株の決算と予想変動幅' : 'Weekly U.S. earnings'}</description>
<pubDate>${new Date(now).toUTCString()}</pubDate>
<language>${l}</language>
<ttl>60</ttl>
<snf:logo><url>${escapeXml(`${base}/feeds/smartnews/logo.png`)}</url></snf:logo>
${weeklyItem(l, base, snap, now)}
</channel>
</rss>`;
  return new Response(xml, { headers: {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Cache-Control': 'public, max-age=0, s-maxage=3600',
  } });
}
