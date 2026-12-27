// /[locale]/stock-split-history — 액면분할 기록 모음. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { PRICE_COPY, priceDatePath } from '@/lib/seo/priceOnDate';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { HIST_COPY, splitPath } from '@/lib/seo/splitHistory';
import { SPLIT_HUB_COPY, splitHubFacts, splitHubPath as path, splitHubRows } from '@/lib/seo/splitHub';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
const CSS = `
.sb-n{display:block;font-size:16px;font-weight:750;line-height:1.35;color:#17191E;text-decoration:none}
.sb-r{display:block;font-size:15px;font-weight:700;line-height:1.35}
.mv table{margin-top:18px}
.mv td:nth-child(2),.mv th:nth-child(2){text-align:left;white-space:nowrap}
.mv td:first-child{padding-right:10px}
.mv td:last-child{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:750}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = SPLIT_HUB_COPY[l], f = splitHubFacts(l), base = publicBase(), url = `${base}${path(l)}`, title = c.title(f), description = c.desc(f);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function SplitHubPage({ params }: P) {
  const l = toLoc((await params).locale), c = SPLIT_HUB_COPY[l], h = HIST_COPY[l], base = publicBase(), rows = splitHubRows(l), f = splitHubFacts(l), faq = c.faq(f);
  await markPageView('split_history', l);
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.h1, numberOfItems: rows.length, itemListElement: rows.map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: r.name, url: `${base}${splitPath(l, r.t)}` })) },
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` }, { '@type': 'ListItem', position: 2, name: c.h1, item: `${base}${path(l)}` }] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{h.kicker}</div>
      <h1>{c.h1}</h1>
      <p>{c.lead(f)}</p>
      <table>
        <thead><tr>{c.col.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.t}>
          <td><a className="sb-n" href={splitPath(l, r.t)}>{r.name}</a><small>{r.n ? `${r.t} · ${c.times(r)}` : r.t}</small></td>
          <td>{r.n ? <><b className="sb-r">{r.ratio}</b><small>{r.date}</small></> : <small>{c.none}</small>}</td>
          <td>{r.n ? r.shares : '1'}</td>
        </tr>)}</tbody>
      </table>
      <p className="note">{c.note(f)}</p>

      <h2>{c.howT}</h2>
      <p>{c.how(f)}</p>
      <h2>{h.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <div className="mv-more" style={{ marginTop: 28 }}>
        <a href={priceDatePath(l)}>{PRICE_COPY[l].h1}</a>
        <a href={`/${l}/stock-splits-2027`}>{c.more}</a>
      </div>
      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_split_hub&l=${l}`} rel="nofollow noopener">{h.app}</a>
        <p>{h.appNote}</p>
      </div>
      <footer>{h.disc}</footer>
    </main>
  );
}
