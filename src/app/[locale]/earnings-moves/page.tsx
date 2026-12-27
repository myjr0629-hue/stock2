// /[locale]/earnings-moves — 「실적 발표 뒤 가장 많이 움직인 종목」 순위. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, longDate, nameWithTicker, toLoc } from '@/lib/seo/earningsPage';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { MOVES_COPY, MOVES_POPULAR, avgText, median, rankMoves, type MoveRank } from '@/lib/seo/earningsMoves';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { YEAR_COPY } from '@/lib/seo/yearReturns';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
const TOP = 30, CALM = 10;
const path = (l: string) => `/${l}/earnings-moves`;
const { ranks, from, to } = rankMoves();
const facts = (l: ReturnType<typeof toLoc>) => {
  const top = ranks[0]!, calm = ranks[ranks.length - 1]!;
  return { top: nameWithTicker(top.t, l), topAvg: avgText(top.avg), n: ranks.length, mid: avgText(median(ranks)), calm: nameWithTicker(calm.t, l), calmAvg: avgText(calm.avg) };
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const l = toLoc((await params).locale), c = MOVES_COPY[l], base = publicBase(), url = `${base}${path(l)}`;
  const title = c.title(TOP), description = c.desc(facts(l));
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ', images: [`${base}/og-brand.png`] },
    twitter: { card: 'summary_large_image', title, description, images: [`${base}/og-brand.png`] },
  };
}

export default async function EarningsMovesPage({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = MOVES_COPY[l], base = publicBase(), a = facts(l);
  await markPageView('earnings_moves', l);
  const faq = c.faq(a);
  const popular = ranks.filter((r) => (MOVES_POPULAR as readonly string[]).includes(r.t));
  const place = new Map(ranks.map((r, i) => [r.t, i + 1]));
  const table = (rows: MoveRank[]) => (
    <table>
      <thead><tr><th scope="col" colSpan={2}>{c.col[0]}</th><th scope="col">{c.col[1]}</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.t} data-t={r.t}>
          <td className="n">{place.get(r.t)}</td>
          <td><a href={earningsPath(l, r.t)}>{nameWithTicker(r.t, l)}</a><small>{c.line(r)}</small></td>
          <td>{avgText(r.avg)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.h1, numberOfItems: TOP, itemListElement: ranks.slice(0, TOP).map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: nameWithTicker(r.t, l), url: `${base}${earningsPath(l, r.t)}` })) },
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.hub, item: `${base}${earningsPath(l)}` },
      { '@type': 'ListItem', position: 3, name: c.h1, item: `${base}${path(l)}` },
    ] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{c.kicker}</div>
      <h1>{c.h1}</h1>
      <p>{c.lead(a)}</p>

      <h2>{c.topT(TOP)}</h2>
      {table(ranks.slice(0, TOP))}
      <p className="note">{c.note(ranks.length, longDate(from, l), longDate(to, l))}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_earnmoves&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.popT}</h2>
      {table(popular)}

      <h2>{c.calmT(CALM)}</h2>
      {table(ranks.slice(-CALM).reverse())}

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={earningsPath(l)}>{c.hub}</a>
        <a href={`/${l}/earnings-week`}>{c.week}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/why/${WHY_BUSINESS_PATH}`}>{WHY_BUSINESS_COPY[l].linkOut}</a>
        <a href={`/${l}/tools/expected-move`}>{EM_COPY[l].h1}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
