// /[locale]/dogs-of-the-dow-2027 — 「다우의 개 2027」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { CES_COPY } from '@/lib/seo/ces';
import { JANUARY_COPY } from '@/lib/seo/januaryEffect';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { moveText } from '@/lib/seo/earningsHistory';
import { DOG_COPY, dogFacts, dogName, dogYears, dowDogs, yieldText, type Dog } from '@/lib/seo/dowDogs';
import { MY_COPY } from '@/lib/seo/my2026';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { DIVIDEND_COPY } from '@/lib/seo/dividendYields';
import { WhyAppBar, DOGS_BAR_LINE, DOGS_BAR_SUB } from '@/components/seo/WhyAppBar';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SP_COPY, YEAR_COPY, usd } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/dogs-of-the-dow-2027`;
const CSS = `
.dg-vs{display:grid;grid-template-columns:1fr 1fr;margin:14px 0 10px;border-top:2px solid #17191E;border-bottom:1px solid #E7E3DA}
.dg-vs div{padding:14px 0}
.dg-vs div+div{padding-left:18px;border-left:1px solid #E7E3DA}
.dg-vs b{display:block;font-size:32px;line-height:1.2;font-weight:900;font-variant-numeric:tabular-nums}
.dg-vs span{display:block;font-size:14px;font-weight:700;color:#17191E}
.mv td small i{font-style:normal;font-weight:700;color:#C2410C}
.mv .dg-y th,.mv .dg-y td{width:33.3%;font-variant-numeric:tabular-nums}
.mv .dg-y td,.mv .dg-y td:last-child{font-size:16px;font-weight:500}
.mv .dg-y b{font-weight:850}
.mv .dg-y th:nth-child(2),.mv .dg-y td:nth-child(2){text-align:right}
.dg-n{display:block;font-size:15.5px;font-weight:750;line-height:1.4}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = DOG_COPY[l], a = dogFacts(l), base = publicBase(), url = `${base}${path(l)}`, title = c.title(a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function DowDogsPage({ params }: P) {
  const l = toLoc((await params).locale), c = DOG_COPY[l], base = publicBase(), h = dowDogs(), a = dogFacts(l), faq = c.faq(a), small = h.top.filter((r) => h.small.has(r.t)).sort((x, y) => x.price - y.price);
  await markPageView('dow_dogs', l);
  const name = (t: string) => (isEarningsPageTicker(t) ? <a href={earningsPath(l, t)}>{dogName(t, l)}</a> : <b className="dg-n">{dogName(t, l)}</b>);
  const yields = (rows: Dog[], from: number) => (
    <table>
      <thead><tr><th scope="col" colSpan={2}>{c.c0[0]}</th><th scope="col">{c.c0[1]}</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.t} data-t={r.t}><td className="n">{from + i}</td><td>{name(r.t)}<small>{c.sub(usd(r.price), usd(r.annual))}{from === 1 && h.small.has(r.t) && <> · <i>{c.small}</i></>}</small></td><td>{yieldText(r.yield)}</td></tr>)}</tbody>
    </table>
  );
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.h1, numberOfItems: h.top.length, itemListElement: h.top.map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: dogName(r.t, l) })) },
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` }, { '@type': 'ListItem', position: 2, name: c.h1, item: `${base}${path(l)}` }] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{c.kicker}</div>
      <h1>{c.h1}</h1>
      <p>{c.lead(a)}</p>

      <h2>{c.t0(a)}</h2>
      {yields(h.top, 1)}
      <p className="note">{c.n0(a)}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_dogs2027&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.ts}</h2>
      <table>
        <thead><tr><th scope="col" colSpan={2}>{c.cs[0]}</th><th scope="col">{c.cs[1]}</th></tr></thead>
        <tbody>{small.map((r, i) => <tr key={r.t}><td className="n">{i + 1}</td><td>{name(r.t)}<small>{c.ss(yieldText(r.yield))}</small></td><td>{usd(r.price)}</td></tr>)}</tbody>
      </table>
      <p className="note">{c.ns(a)}</p>

      <h2>{c.t1}</h2>
      <div className="dg-vs">
        <div><span>{c.vs[0]}</span><b>{a.avg}</b></div>
        <div><span>{c.vs[1]}</span><b>{a.dow}</b></div>
      </div>
      <table>
        <thead><tr><th scope="col" colSpan={2}>{c.c1[0]}</th><th scope="col">{c.c1[1]}</th></tr></thead>
        <tbody>{h.last.map((r, i) => <tr key={r.t}><td className="n">{i + 1}</td><td>{name(r.t)}{r.small && <small><i>{c.sm}</i></small>}</td><td>{moveText(r.pct)}</td></tr>)}</tbody>
      </table>
      <p className="note">{c.n1(a)}</p>

      <h2>{c.tp}</h2>
      <table className="dg-y">
        <thead><tr>{c.cp.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
        <tbody>{dogYears().map((r) => <tr key={r.y}><td>{r.y}</td><td>{r.dogs > r.dow ? <b>{moveText(r.dogs)}</b> : moveText(r.dogs)}</td><td>{r.dow > r.dogs ? <b>{moveText(r.dow)}</b> : moveText(r.dow)}</td></tr>)}</tbody>
      </table>
      <p className="note">{c.np(a)}</p>

      <h2>{c.t2}</h2>
      {yields(h.rest, 11)}

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/january-effect`}>{JANUARY_COPY[l].link}</a>
        <a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={`/${l}/sp500-dividend-stocks`}>{DIVIDEND_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
      </div>
      <WhyAppBar l={l} from="seo_dogs2027" line={DOGS_BAR_LINE} sub={DOGS_BAR_SUB} />
      <footer>{c.disc}</footer>
    </main>
  );
}
