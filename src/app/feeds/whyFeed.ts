import { moveLanguageFits } from '@/lib/ai/watchlistMoveGuard';
import type { Loc } from '@/lib/earningsWeek';
import { percent, timeET, WHY_COPY, whyHeading, whyPath } from '@/lib/seo/whyPage';
import { MARKET_COPY, marketHeading, marketSummary, rankedFunds, fundName, reasonContext } from '@/lib/seo/whyMarket';
import { readWhyMarket } from '@/services/whyMarketService';
import { readWhyFeed, type WhyMove } from '@/services/whyPageService';

export const feedMinutes = 10;

export const escapeXml = (s: string) => s
  .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/[<>&"']/g, c => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  }[c]!));

export function rssResponse(xml: string) {
  return new Response(xml, { headers: {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Cache-Control': `public, max-age=0, s-maxage=${feedMinutes * 60}`,
  } });
}

const jargon = /\b(?:gamma|max[ -]?pain|dark[ -]?pools?)\b|감마|맥스\s*페인|다크\s*풀|ガンマ|マックス[・\s]?ペイン|ダーク[・\s]?プール/i;

function groups(moves: WhyMove[], l: Loc) {
  const sorted = moves.filter(m => moveLanguageFits(m.text[l], m.change)
      && !jargon.test(m.text[l].normalize('NFKC')))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || b.at - a.at || a.ticker.localeCompare(b.ticker));
  const items: WhyMove[][] = [];
  const sectors = new Map<string, WhyMove[]>();
  for (const m of sorted) {
    // 생성 단계에서 원인을 직접 뒷받침하는 기사를 첫 번째로 정렬한다.
    const key = m.cause === 'sector' && [m.date, m.session, Math.sign(m.change),
      m.sources[0].title.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')].join('/');
    const group = key && sectors.get(key);
    if (group) group.push(m);
    else if (items.length < 15) {
      const next = [m];
      items.push(next);
      if (key) sectors.set(key, next);
    }
  }
  return items;
}

function comparison(m: WhyMove, l: Loc) {
  const c = WHY_COPY[l];
  const stamp = timeET(m.at, l);
  const peers = [
    m.sector && [(l === 'en' ? 'sector ETF' : c.sector) + ' ' + m.sector.symbol, percent(m.sector.change)],
    m.market != null && ['S&P 500 ETF (SPY)', percent(m.market)],
  ].filter((x): x is string[] => !!x);
  const change = percent(m.change);
  if (l === 'ja') {
    const changes = [[m.ticker, change], ...peers].map(([t, p]) => t + 'が' + p);
    const phase = m.session === 'closed' ? `通常取引の終値（${stamp}更新）` : `${c[m.session]}（${stamp}時点）`;
    return `${phase}の前営業日終値比は、${changes.join('、')}でした。`;
  }
  if (l === 'ko') {
    const changes = [[m.ticker, change], ...peers].map(([t, p]) => t + ' ' + p);
    const phase = m.session === 'closed' ? `정규장 마감(기사 갱신 ${stamp})` : `${c[m.session]}(${stamp})`;
    return `${phase} 기준 전 거래일 종가 대비 등락률은 ${changes.join(', ')}였습니다.`;
  }
  const other = peers.map(([t, p]) => p + ' for the ' + t);
  const phase = m.session === 'closed' ? `At the regular close (updated ${stamp})`
    : `As of ${stamp} in ${m.session === 'pre' ? 'premarket' : 'regular'} trading`;
  const move = (m.change > 0 ? 'up ' : 'down ') + Math.abs(m.change).toFixed(2) + '%';
  const benchmarks = other.length ? ', compared with ' + other.join(' and ') : '';
  return `${phase}, ${m.ticker} was ${move} from the previous close${benchmarks}.`;
}

function paragraphs([m, ...others]: WhyMove[], l: Loc) {
  const stamp = (ms: number) => l === 'ja' ? '（' + timeET(ms, l) + '）' : ' (' + timeET(ms, l) + ')';
  const separator = l === 'ja' ? '、' : ', ';
  const sources = m.sources.map(a => a.source + stamp(Date.parse(a.publishedAt))).join(separator);
  const peers = others.map(p => p.ticker + ' ' + percent(p.change) + stamp(p.at)).join(separator);
  const related = {
    en: `Other moves in the sector included ${peers}.`,
    ja: `同業他社の騰落率は${peers}でした。`,
    ko: `같은 업종의 다른 종목 등락률은 ${peers}였습니다.`,
  }[l];
  const disclosure = {
    en: `AI wrote this summary and checked it against reporting from ${sources}.`,
    ja: `この記事はAIが作成し、${sources}の報道と照合しました。`,
    ko: `AI가 작성한 이 글은 ${sources} 보도와 대조했습니다.`,
  }[l];
  return [m.text[l], comparison(m, l), ...(others.length ? [related] : []), disclosure,
    { en: 'This is not investment advice.', ja: 'この記事は投資助言を目的としたものではありません。', ko: '이 글은 투자 조언이 아닙니다.' }[l]];
}

export async function whyItems(l: Loc, base: string, now: number, channel: 'smartnews' | 'rss') {
  const moves = await readWhyFeed(now).catch(() => []);
  const market = await readWhyMarket(now).catch(() => null);
  function item(slug: string, heading: { title: string; description: string }, day: string, session: string, at: number, lines: string[]) {
    const url = base + whyPath(l, slug);
    const image = escapeXml(url + '/opengraph-image');
    const body = lines.map(s => `<p>${escapeXml(s)}</p>`).join('');
    return `<item>
<title>${escapeXml(heading.title)}</title>
<link>${escapeXml(url + '?from=' + channel + '_' + l)}</link>
<guid isPermaLink="false">signumhq:why:${slug}:${day}:${session}</guid>
<pubDate>${new Date(at).toUTCString()}</pubDate>
<dc:creator>SIGNUM HQ</dc:creator>
<media:thumbnail url="${image}"/>
<description>${escapeXml(heading.description)}</description>
<content:encoded><![CDATA[<img src="${image}" alt="${slug}"/>${body}]]></content:encoded>
</item>`;
  }
  const items = groups(moves, l).map(group => {
    const m = group[0];
    const heading = whyHeading({ ticker: m.ticker, current: m, day: m.date, now }, l);
    return item(m.ticker, heading, m.date, m.session, m.at, paragraphs(group, l));
  });
  if (market?.modified && market.reason) {
    const h = marketHeading(market, l), c = MARKET_COPY[l];
    const funds = ([1, -1] as const).flatMap(sign => {
      const rows = rankedFunds(market, sign).map(({ ticker, quote }) =>
        fundName(ticker, l) + ' ' + percent(quote.change) + ' (' + timeET(quote.at, l) + ')');
      return rows.length ? [[sign > 0 ? c.gain : c.loss, ...rows].join(' · ')] : [];
    });
    const sources = market.reason.sources.map(a => a.source + ' (' + timeET(Date.parse(a.publishedAt), l) + ')');
    items.unshift(item('market', h, market.day, market.session, market.reason.at, [
      h.description, reasonContext(market.reason, l), marketSummary(market, l), ...funds, [WHY_COPY[l].sources, ...sources].join(' · '), c.ai, WHY_COPY[l].note,
    ]));
  }
  return items.join('\n');
}

const NEWS_WINDOW_MS = 48 * 3600_000;

/** 뉴스 사이트맵 — 종목마다 가장 최근 이유 하나, 화면 제목과 같은 제목. 구글 기준대로 48시간이 지나면 뺀다. */
export async function newsSitemap(base: string, now: number): Promise<string> {
  const [moves, market] = await Promise.all([readWhyFeed(now), readWhyMarket(now).catch(() => null)]);
  const fresh = (at: number) => at <= now && now - at < NEWS_WINDOW_MS;
  const latest = new Map<string, WhyMove>();
  for (const m of moves) if (fresh(m.at) && m.at > (latest.get(m.ticker)?.at ?? 0)) latest.set(m.ticker, m);
  const entry = (l: Loc, slug: string, title: string, at: number) => `<url><loc>${escapeXml(base + whyPath(l, slug))}</loc><news:news><news:publication><news:name>SIGNUM HQ</news:name><news:language>${l}</news:language></news:publication><news:publication_date>${new Date(at).toISOString()}</news:publication_date><news:title>${escapeXml(title)}</news:title></news:news></url>`;
  const urls = (['en', 'ja', 'ko'] as const).flatMap(l => [
    ...(market?.modified && market.reason && fresh(market.reason.at) ? [entry(l, 'market', marketHeading(market, l).title, market.reason.at)] : []),
    ...[...latest.values()].filter(m => moveLanguageFits(m.text[l], m.change)).sort((a, b) => b.at - a.at || a.ticker.localeCompare(b.ticker))
      .map(m => entry(l, m.ticker, whyHeading({ ticker: m.ticker, current: m, day: m.date, now }, l).title, m.at)),
  ]).slice(0, 1000);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">${urls.join('\n')}</urlset>`;
}
