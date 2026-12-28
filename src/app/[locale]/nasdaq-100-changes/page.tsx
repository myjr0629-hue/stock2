import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { ANT_COPY } from '@/lib/seo/antLockup';
import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import ndx from '@/data/ndx.json';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { DOG_COPY } from '@/lib/seo/dowDogs';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { MY_COPY } from '@/lib/seo/my2026';
import { added, changeDate, changeReason, NDX_COPY, ndxName, ndxReturns, removed, type NdxStock } from '@/lib/seo/ndxChanges';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SPLIT_COPY } from '@/lib/seo/stockSplits';
import { whyPath } from '@/lib/seo/whyPage';
import { SP_COPY, YEAR_COPY } from '@/lib/seo/yearReturns';
import { isWhyTicker } from '@/services/whyPageService';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/nasdaq-100-changes`;
const CSS = `
.mv.ndx{box-sizing:border-box;width:100%;min-width:0;overflow-wrap:anywhere}
.ndx:lang(ko){word-break:keep-all}
.ndx .date{white-space:nowrap}
.ndx-top{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:14px}
.ndx-top h2{margin:0 0 8px}
.ndx-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:14px;list-style:none;margin:0;padding:0}
.ndx-grid li{border-top:1px solid #E7E3DA;padding:8px 0;font-size:13.5px;line-height:1.4;color:#55606B}
.ndx-grid b{display:block;font-size:15px;color:#17191E}
.ndx-grid a{display:block;color:inherit;text-decoration:none}
.ndx-grid a b{text-decoration:underline;text-underline-offset:3px;text-decoration-color:#A6AAB0}
.ndx-top h3{font-size:15px;margin:0 0 5px;color:#2F7D5B}
.ndx-top ul{list-style:none;margin:0;padding:0}
.ndx-top section:last-child h3{color:#C2410C}
.ndx table{table-layout:fixed}
.ndx td{font-size:14px;padding:8px 0}
.ndx .returns th:first-child{width:22%}
.ndx .returns th:last-child{width:40%}
.ndx .returns td:last-child{white-space:normal;font-size:15px}
.ndx .returns small{font-weight:500}
.ndx .returns tr:nth-child(11) td{border-top:2px solid #C1BAB0}
.ndx .history th:first-child{width:26%}
.ndx .history th:nth-child(2),.ndx .history th:nth-child(3){width:19%}
.ndx .history :is(th,td):last-child{text-align:left;white-space:normal;padding-left:4px}
.ndx .history td:last-child{font-size:13.5px;font-weight:500}
.ndx .history td:first-child{font-size:13px}
.ndx .history b{display:block}
.ndx .members{margin-top:12px}
@media(min-width:560px){.ndx .history b{display:inline-block;margin-right:8px}.ndx-grid li{font-size:15px}}
`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), { title, desc: description } = NDX_COPY[l], base = publicBase(), url = base + path(l);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function NdxChangesPage({ params }: Props) {
  const l = toLoc((await params).locale), c = NDX_COPY[l], common = YEAR_COPY[l], base = publicBase(), returns = ndxReturns(l);
  await markPageView('ndx_changes', l);
  const dates = (s: string) => l === 'ja' ? s.split(/((?:\d+年)?\d+月\d+日)/).map((x, i) => i % 2 ? <span key={i} className="date">{x}</span> : x) : s;
  const stock = (s: NdxStock) => <><b>{s.t}</b>{ndxName(s, l)}</>;
  const column = (title: string, stocks: NdxStock[]) => (
    <section><h3>{title}</h3><ul>{stocks.map(s => <li key={s.t}>{stock(s)}</li>)}</ul></section>
  );
  const tickers = (stocks: NdxStock[]) => stocks.length ? stocks.map(s => <b key={s.t}>{s.t}</b>) : '—';
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: c.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1, item: base + path(l) },
    ] },
  ] };
  return (
    <main className="mv ndx" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">Nasdaq-100 · 2026</div>
      <h1>{c.h1}</h1>
      <section className="ndx-top">
        <h2>{dates(c.date)}</h2>
        <div className="ndx-grid">{column(c.inTitle, added)}{column(c.outTitle, removed)}</div>
        <p className="note">{dates(c.lead)}</p>
      </section>

      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{common.appT}</b>
          <a href={`${base}/app?from=seo_ndx&l=${l}`} rel="nofollow noopener">{common.app}</a>
          <p>{common.appNote}</p>
        </div>
      </WebOnlyAppLink>

      <h2>{c.returns}</h2>
      <p className="note">{dates(c.basis(returns.asOf))}</p>
      <table className="returns">
        <thead><tr><th scope="col">{c.ticker}</th><th scope="col">{c.status}</th><th scope="col">{c.ytd}</th></tr></thead>
        <tbody>{returns.rows.map(r => <tr key={r.t}><td><b>{r.t}</b></td><td>{r.status}</td><td>{r.value ?? <small>{r.reason}</small>}</td></tr>)}</tbody>
      </table>

      <h2>{c.history}</h2>
      <table className="history">
        <thead><tr><th scope="col">{c.day}</th><th scope="col">{c.in}</th><th scope="col">{c.out}</th><th scope="col">{c.why}</th></tr></thead>
        <tbody>{ndx.changes.map(row => (
          <tr key={row.effective ? row.effective + row.type : row.removed[0].t}>
            <td><span className="date">{changeDate(row, l)}</span>{row.confidence === 'two_third_party' && '*'}</td>
            <td>{tickers(row.added)}</td><td>{tickers(row.removed)}</td><td>{changeReason(row, l)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="note">{c.grades}</p>

      <h2>{c.members}</h2>
      <p className="note">{c.checked}</p>
      <ul className="ndx-grid members">{ndx.members.map(s => (
        <li key={s.t}>{isWhyTicker(s.t) ? <a href={whyPath(l, s.t)}>{stock(s)}</a> : stock(s)}</li>
      ))}</ul>

      <h2>{common.faqT}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{dates(a)}</p></section>)}
      <h2>{common.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>
        <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>
        <a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a>
        <a href={`/${l}/stock-splits-2027`}>{SPLIT_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
      </div>
      <footer>{dates(c.source)}<br />{c.trademark} {common.disc}</footer>
    </main>
  );
}
