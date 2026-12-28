// /[locale]/sp500-forecast-2027 — 월가가 공개한 2027년 말 S&P 500 목표치. 공개·색인 대상, 저장 자료만. (2026-12-27)
import type { Metadata } from 'next';
import { CES_COPY } from '@/lib/seo/ces';
import { JANUARY_COPY } from '@/lib/seo/januaryEffect';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SPT_COPY, firmName, num, pctOf, spTargets, tFacts } from '@/lib/seo/spTargets';
import { longDate } from '@/lib/seo/stockSplits';
import { SP_COPY, YEAR_COPY } from '@/lib/seo/yearReturns';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/sp500-forecast-2027`;
const CSS = `
.st-vs{display:grid;grid-template-columns:1fr 1fr;margin:20px 0 0;border-top:2px solid #17191E;border-bottom:1px solid #E7E3DA}
.st-vs div{padding:14px 0;min-width:0}
.st-vs div+div{padding-left:16px;border-left:1px solid #E7E3DA}
.st-vs b{display:block;font-size:27px;line-height:1.3;font-weight:900;font-variant-numeric:tabular-nums}
.st-vs span{display:block;font-size:14px;font-weight:700}
.st-vs small{display:block;font-size:13.5px;color:#66707B}
.st-n{display:block;font-size:15.5px;font-weight:750;line-height:1.4}
.mv td small a{display:inline;font-size:13px;font-weight:600;color:#66707B;text-decoration:underline;text-underline-offset:2px}
.mv td:last-child small{font-weight:650}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = SPT_COPY[l], a = tFacts(l), base = publicBase(), url = `${base}${path(l)}`, title = c.title(a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function SpForecastPage({ params }: P) {
  const l = toLoc((await params).locale), c = SPT_COPY[l], base = publicBase(), h = spTargets(), a = tFacts(l), faq = c.faq(a);
  await markPageView('sp_forecast', l);
  const ld = { '@context': 'https://schema.org', '@graph': [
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
      <div className="st-vs">{c.stats(a).map(([k, v, f]) => <div key={k}><span>{k}</span><b>{v}</b><small>{f}</small></div>)}</div>

      <h2>{c.tblT}</h2>
      <table>
        <thead><tr><th scope="col">{c.col[0]}</th><th scope="col">{c.col[1]}</th></tr></thead>
        <tbody>{h.rows.map((r) => <tr key={r.firm}><td><b className="st-n">{firmName(r.firm, l)}</b><small>{longDate(r.date, l)}{r.prev ? ` · ${c.from(num(r.prev))}` : ''} · <a href={r.src} rel="nofollow noopener" target="_blank">{c.src}</a></small></td><td>{num(r.target)}<small>{pctOf(r.target, h.spx.close)}</small></td></tr>)}</tbody>
      </table>
      <p className="note">{c.note(a)}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_spforecast&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.lastT(a)}</h2>
      <p>{c.last(a)}</p>
      <table>
        <thead><tr><th scope="col">{c.lastC[0]}</th><th scope="col">{c.lastC[1]}</th></tr></thead>
        <tbody>{h.last.map((r) => <tr key={r.firm}><td><b className="st-n">{firmName(r.firm, l)}</b></td><td>{num(r.target)}<small>{pctOf(r.target, h.spx.close)}</small></td></tr>)}</tbody>
      </table>
      <p className="note">{c.lastN(a)}</p>

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/january-effect`}>{JANUARY_COPY[l].link}</a>
        <a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/stock-splits-2027`}>{{ en: 'Upcoming stock splits in 2027', ko: '미국 주식 액면분할 2027 예정 일정', ja: '2027年の米国株の株式分割予定' }[l]}</a>
        <a href={`/${l}/why/${WHY_BUSINESS_PATH}`}>{WHY_BUSINESS_COPY[l].linkOut}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
