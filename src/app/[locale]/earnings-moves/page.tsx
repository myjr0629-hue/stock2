// /[locale]/earnings-moves — 「실적 발표 뒤 가장 많이 움직인 종목」 순위. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, longDate, nameWithTicker, toLoc } from '@/lib/seo/earningsPage';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { MOVES_COPY, MOVES_POPULAR, avgText, median, rankMoves, type MoveRank } from '@/lib/seo/earningsMoves';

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

const CSS = `
.mv{max-width:720px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.mv:lang(ja){word-break:normal}
.mv *{box-sizing:border-box}
.mv-k{font-size:12px;font-weight:800;color:#C2410C}
.mv h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 10px}
.mv h2{font-size:19px;font-weight:850;margin:32px 0 6px}
.mv h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.mv p{font-size:15.5px;color:#3A424C;margin:0}
.mv table{width:100%;border-collapse:collapse}
.mv th{font-size:12px;font-weight:700;color:#66707B;text-align:left;padding:8px 0}
.mv td{padding:11px 0;border-top:1px solid #EEE9E0;vertical-align:top}
.mv .n{width:34px;font-size:14px;font-weight:700;color:#66707B;font-variant-numeric:tabular-nums;padding-top:13px}
.mv td a{display:block;font-size:15.5px;font-weight:750;line-height:1.4;color:#17191E;text-decoration:none}
.mv td small{display:block;font-size:13px;color:#66707B;margin-top:2px}
.mv th:last-child,.mv td:last-child{text-align:right;white-space:nowrap;padding-left:12px}
.mv td:last-child{font-size:17px;font-weight:850;font-variant-numeric:tabular-nums}
.mv .note{font-size:13px;color:#66707B;margin-top:12px}
.mv-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.mv-app b{display:block;font-size:17px;margin-bottom:10px}
.mv-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.mv-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.mv-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.mv footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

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
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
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
        <a href={`/${l}/tools/expected-move`}>{EM_COPY[l].h1}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
