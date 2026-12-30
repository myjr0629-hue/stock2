// /[locale]/stock-splits-2027 — 「미국 주식 액면분할 2027」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { ANT_COPY } from '@/lib/seo/antLockup';
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { MY_COPY } from '@/lib/seo/my2026';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { PRICE_COPY, priceDatePath } from '@/lib/seo/priceOnDate';
import { WhyAppBar } from '@/components/seo/WhyAppBar';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { HIST_COPY, SPLIT_TICKERS, bareName, splitPath } from '@/lib/seo/splitHistory';
import { splitHubPath } from '@/lib/seo/splitHub';
import { SPLIT_COPY, longDate, ratioText, splitFacts, splitName, stockSplits, type Split } from '@/lib/seo/stockSplits';
import { SP_COPY, YEAR_COPY, usd } from '@/lib/seo/yearReturns';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/stock-splits-2027`;
const CSS = `
.ss-n{display:block;font-size:15.5px;font-weight:750;line-height:1.4}
.mv p.ss-none{margin-top:10px;padding:14px 0;border-top:1px solid #EEE9E0;border-bottom:1px solid #EEE9E0;font-weight:700;color:#17191E}
.ss-o{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px}
.ss-o a{font-size:15px;font-weight:650;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = SPLIT_COPY[l], a = splitFacts(l), base = publicBase(), url = `${base}${path(l)}`, title = c.title(a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function StockSplitsPage({ params }: P) {
  const l = toLoc((await params).locale), c = SPLIT_COPY[l], base = publicBase(), h = stockSplits(), a = splitFacts(l), faq = c.faq(a);
  await markPageView('stock_splits', l);
  const name = (s: { t: string; name?: string }) => (isEarningsPageTicker(s.t) ? <a href={earningsPath(l, s.t)}>{splitName(s, l)}</a> : <b className="ss-n">{splitName(s, l)}</b>);
  const splits = (rows: Split[], head: [string, string]) => (
    <table>
      <thead><tr><th scope="col">{head[0]}</th><th scope="col">{head[1]}</th></tr></thead>
      <tbody>{rows.map((s) => <tr key={s.t + s.date}><td>{name(s)}<small>{longDate(s.date, l)}</small></td><td>{ratioText(s.ratio, l)}</td></tr>)}</tbody>
    </table>
  );
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: [[c.metaT, c.meta] as [string, string], ...faq].map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` }, { '@type': 'ListItem', position: 2, name: c.h1, item: `${base}${path(l)}` }] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{c.kicker}</div>
      <h1>{c.h1}</h1>
      <p>{c.lead(a)}</p>

      <h2>{c.upT}</h2>
      {h.up.length ? splits(h.up, c.upC) : <p className="ss-none">{c.none(a)}</p>}
      <p className="note">{c.upN(a)}</p>

      <h2>{c.revUpT}</h2>
      <p>{c.revUpP}</p>
      {splits(h.reverseUp, c.upC)}
      <p className="note">{c.revUpN}</p>

      <h2>{c.metaT}</h2>
      <p>{c.meta}</p>
      <p className="note">{c.metaSrc}</p>

      <h2>{c.doneT}</h2>
      {splits(h.done, c.doneC)}
      <p className="note">{c.doneN}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_splits2027&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.prT}</h2>
      <p>{c.prP}</p>
      <table>
        <thead><tr><th scope="col" colSpan={2}>{c.prC[0]}</th><th scope="col">{c.prC[1]}</th></tr></thead>
        <tbody>{h.pricey.map((r, i) => <tr key={r.t}><td className="n">{i + 1}</td><td>{name(r)}<small>{r.last ? c.last(r.last.year, ratioText(r.last.ratio, l)) : c.never}</small></td><td>{usd(r.price)}</td></tr>)}</tbody>
      </table>
      <p className="note">{c.prN(a)}</p>

      {h.reverse.length > 0 && <><h2>{c.revT}</h2>{splits(h.reverse, c.doneC)}</>}

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2><a href={splitHubPath(l)} style={{ color: 'inherit' }}>{HIST_COPY[l].hubT}</a></h2>
      <div className="ss-o">{SPLIT_TICKERS.map((t) => <a key={t} href={splitPath(l, t)}>{bareName(t, l)}</a>)}</div>

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={priceDatePath(l)}>{PRICE_COPY[l].h1}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>
        <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>
        <a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/why/${WHY_BUSINESS_PATH}`}>{WHY_BUSINESS_COPY[l].linkOut}</a>
      </div>
      <WhyAppBar l={l} from="seo_splits2027" />
      <footer>{c.disc}</footer>
    </main>
  );
}
