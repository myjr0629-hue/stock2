import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { tickerName } from '@/lib/app/tickerNames';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { DIVIDEND_COPY, dividendFacts, dividendYields } from '@/lib/seo/dividendYields';
import { DOG_COPY, yieldText } from '@/lib/seo/dowDogs';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { MY_COPY } from '@/lib/seo/my2026';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { bareName } from '@/lib/seo/splitHistory';
import { whyPath } from '@/lib/seo/whyPage';
import { SP_COPY, YEAR_COPY, moveText, usd } from '@/lib/seo/yearReturns';
import { isWhyTicker } from '@/services/whyPageService';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/sp500-dividend-stocks`;
const CSS = `
.mv.dividends{box-sizing:border-box;width:100%;min-width:0;overflow-wrap:anywhere}
.dividends:lang(ko){word-break:keep-all}
.dividends .date{white-space:nowrap}
.dy-top{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:14px}
.dy-top ol{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));list-style:none;padding:0;margin:10px 0}
.dy-top li{font-size:14px;font-weight:750}
.dy-top li+li{border-left:1px solid #E7E3DA;padding-left:12px}
.dy-top b{display:block;font-size:clamp(21px,6vw,30px);line-height:1.3;font-variant-numeric:tabular-nums}
.dy-top span{color:#66707B}
.dividends table{table-layout:fixed;font-variant-numeric:tabular-nums}
.dividends tr :is(th,td):nth-child(n+3){text-align:right;white-space:nowrap;padding-left:0}
.dividends td,.dividends td:last-child{font-size:14px;font-weight:600;line-height:22px}
.dividends td:first-child{color:#66707B;font-size:13px}
.dividends td:nth-child(3){font-weight:850;font-size:15px}
.dividends td a{line-height:22px;text-decoration:underline;text-underline-offset:3px;text-decoration-color:#A6AAB0}
/* 티커 링크는 손가락 크기(44px)를 지키고 이름만 끌어올린다 */
.dividends td small{font-size:12px;font-weight:400;line-height:1.4;margin-top:-14px;pointer-events:none}
.dividends ul{list-style:disc;padding-left:1.2em;font-size:15px}
@media(min-width:541px){
.dividends th:first-child{width:7%}
.dividends th:nth-child(2){width:36%}
.dividends th:last-child{width:20%}
}
@media(max-width:540px){
.dividends th{font-size:11px}
.dividends table,.dividends thead,.dividends tbody{display:block}
.dividends tr{display:grid;grid-template-columns:7% 36% 18.5% 18.5% 20%}
.dividends tbody tr{padding:9px 0;border-top:1px solid #EEE9E0}
.dividends tbody td{padding:0;border:0}
.dividends tbody td:nth-child(2){display:contents}
.dividends td small{grid-column:2/-1;grid-row:2}
}
`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), c = DIVIDEND_COPY[l], base = publicBase(), url = base + path(l);
  const title = c.title, description = c.desc(dividendFacts(l, dividendYields()));
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function DividendPage({ params }: Props) {
  const l = toLoc((await params).locale), c = DIVIDEND_COPY[l], common = YEAR_COPY[l], base = publicBase();
  const h = dividendYields(), facts = dividendFacts(l, h), faq = c.faq(facts);
  await markPageView('dividend_yields', l);
  const name = (t: string) => tickerName(t, l, bareName(t, l));
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.h1, numberOfItems: h.rows.length, itemListElement: h.rows.map(({ t }, i) => ({ '@type': 'ListItem', position: i + 1, name: name(t) })) },
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1, item: base + path(l) },
    ] },
  ] };
  return (
    <main className="mv dividends" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">S&amp;P 500 · 2027</div>
      <h1>{c.h1}</h1>
      <section className="dy-top">
        <p className="date">{c.close(facts.date)}</p>
        <ol>{h.rows.slice(0, 3).map((r, i) => <li key={r.t}><span>{i + 1}</span> {r.t}<b>{yieldText(r.yield)}</b></li>)}</ol>
        <p>{c.down(h.down)}</p>
      </section>
      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{common.appT}</b>
          <a href={`${base}/app?from=seo_dividend&l=${l}`} rel="nofollow noopener">{common.app}</a>
          <p>{common.appNote}</p>
        </div>
      </WebOnlyAppLink>

      <h2>{c.table}</h2>
      <table>
        <thead><tr><th scope="col">#</th>{c.cols.map(x => <th scope="col" key={x}>{x}</th>)}</tr></thead>
        <tbody>{h.rows.map((r, i) => (
          <tr key={r.t} data-t={r.t}>
            <td>{i + 1}</td>
            <td>{isWhyTicker(r.t) ? <a href={whyPath(l, r.t)}>{r.t}</a> : <b>{r.t}</b>}<small>{name(r.t)}</small></td>
            <td>{yieldText(r.yield)}</td>
            <td>{usd(r.annual)}{r.kind === 'variable' && '*'}</td>
            <td>{moveText(r.pct)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="note">{c.variable} {h.rows.some(r => r.t === 'PGR') && c.pgr}</p>
      {h.missing.length > 0 && <p className="note">{c.missing(h.missing.join(', '))}</p>}

      <h2>{c.read}</h2>
      <ul>{c.tips.map(tip => <li key={tip}>{tip}</li>)}</ul>
      <h2>{common.faqT}</h2>
      {faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{l === 'ja' ? a.split(/(\d+年\d+月(?:\d+日)?)/).map((x, i) => i % 2 ? <span key={i} className="date">{x}</span> : x) : a}</p></section>)}

      <h2>{common.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{common.link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={averagePricePath(l)}>{AVG_COPY[l].link}</a>
      </div>
      <footer>{common.disc}</footer>
    </main>
  );
}
