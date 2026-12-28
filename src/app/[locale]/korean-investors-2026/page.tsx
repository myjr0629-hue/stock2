// /[locale]/korean-investors-2026 — 「서학개미 보유 순위와 2026년 성적」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { moveText } from '@/lib/seo/earningsHistory';
import { KR_COPY, koreaHoldings, krFacts, krName, money } from '@/lib/seo/koreaHoldings';
import { MY_COPY } from '@/lib/seo/my2026';
import { DIVIDEND_COPY } from '@/lib/seo/dividendYields';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SP_COPY, YEAR_COPY } from '@/lib/seo/yearReturns';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/korean-investors-2026`;
const CSS = `
.kr-vs{display:grid;grid-template-columns:1fr 1fr;margin:20px 0 0;border-top:2px solid #17191E;border-bottom:1px solid #E7E3DA}
.kr-vs div{padding:14px 0}
.kr-vs div+div{padding-left:18px;border-left:1px solid #E7E3DA}
.kr-vs b{display:block;font-size:34px;line-height:1.15;font-weight:900;font-variant-numeric:tabular-nums}
.kr-vs span{display:block;font-size:14px;font-weight:700;color:#17191E}
.kr-vs small{display:block;font-size:13px;color:#66707B}
.kr-n{display:block;font-size:15.5px;font-weight:750;line-height:1.4}
.kr-mine{display:block;margin-top:14px;font-size:15.5px;font-weight:800;color:#C2410C;text-decoration:none}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = KR_COPY[l], base = publicBase(), url = `${base}${path(l)}`, title = c.title, description = c.desc(krFacts(l));
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function KoreanInvestorsPage({ params }: P) {
  const l = toLoc((await params).locale), c = KR_COPY[l], base = publicBase(), h = koreaHoldings(), a = krFacts(l), faq = c.faq(a);
  await markPageView('korea_2026', l);
  const name = (t: string) => (isEarningsPageTicker(t) ? <a href={earningsPath(l, t)}>{krName(t, l)}</a> : <b className="kr-n">{krName(t, l)}</b>);
  const table = (head: [string, string], rows: { t: string; no: number; sub: string; v: string }[]) => (
    <table>
      <thead><tr><th scope="col" colSpan={2}>{head[0]}</th><th scope="col">{head[1]}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.t} data-t={r.t}><td className="n">{r.no}</td><td>{name(r.t)}<small>{r.sub}</small></td><td>{r.v}</td></tr>)}</tbody>
    </table>
  );
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.t1, numberOfItems: h.held1.length, itemListElement: h.held1.map((r) => ({ '@type': 'ListItem', position: r.no, name: krName(r.t, l) })) },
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
      <div className="kr-vs">
        <div><span>{c.avg[0]}</span><b>{a.weighted}</b><small>{c.avg[1]}</small></div>
        <div><span>{c.spyL}</span><b>{a.spy}</b><small>SPY</small></div>
      </div>
      <a className="kr-mine" href={`/${l}/my-2026`}>{c.mine} →</a>

      <h2>{c.t0}</h2>
      {table(c.c0, h.held0.filter((r) => r.pct !== null).map((r) => ({ t: r.t, no: r.no, sub: money(r.usd, l), v: moveText(r.pct!) })))}
      <p className="note">{c.n0(a)}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_kr2026&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.tn}</h2>
      {table(c.cn, h.net.map((r) => ({ t: r.t, no: r.no, sub: c.buySell(money(r.buy, l), money(r.sell, l)), v: money(r.net, l) })))}
      <p className="note">{c.nn(a)}</p>

      <h2>{c.t1}</h2>
      {table(c.c1, h.held1.map((r) => ({ t: r.t, no: r.no, sub: r.was ? c.was(r.was) : c.wasOut, v: money(r.usd, l) })))}
      <p className="note">{c.n1(a)}</p>

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={`/${l}/sp500-dividend-stocks`}>{DIVIDEND_COPY[l].link}</a>
        <a href={averagePricePath(l)}>{AVG_COPY[l].link}</a>
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/why/${WHY_BUSINESS_PATH}`}>{WHY_BUSINESS_COPY[l].linkOut}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
