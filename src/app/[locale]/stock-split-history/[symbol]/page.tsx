// /[locale]/stock-split-history/<종목> — 종목별 액면분할 기록. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { WhyAppBar } from '@/components/seo/WhyAppBar';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { histCopy, SPLIT_TICKERS, afterPrice, bareName, histFacts, isSplitTicker, pastDate, splitHistory, splitPath as path, splitSymbol } from '@/lib/seo/splitHistory';
import { SPLIT_HUB_COPY, splitHubPath } from '@/lib/seo/splitHub';
import { ratioText } from '@/lib/seo/stockSplits';
import { usd } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string; symbol: string }> };
const CSS = `
.sh-vs{display:grid;grid-template-columns:1fr 1fr;margin:20px 0 0;border-top:2px solid #17191E;border-bottom:1px solid #E7E3DA}
.sh-vs div{padding:14px 0;min-width:0}
.sh-vs div+div{padding-left:16px;border-left:1px solid #E7E3DA}
.sh-vs b{display:block;font-size:25px;line-height:1.3;font-weight:900;font-variant-numeric:tabular-nums}
.sh-vs span{display:block;font-size:14px;font-weight:700}
.sh-d{display:block;font-size:15.5px;font-weight:750;line-height:1.4}
.sh-o{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px}
.sh-o a{font-size:15px;font-weight:650;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
`;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await params, l = toLoc(p.locale), t = splitSymbol(p.symbol); if (!isSplitTicker(t)) return {};
  const c = histCopy(l, t), a = histFacts(t, l), base = publicBase(), url = `${base}${path(l, t)}`, title = c.title(a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x, t)}`])), 'x-default': `${base}${path('en', t)}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function SplitHistoryPage({ params }: P) {
  const p = await params, l = toLoc(p.locale), t = splitSymbol(p.symbol); if (!isSplitTicker(t)) notFound();
  if (decodeURIComponent(p.symbol) !== t.replace('.', '-')) permanentRedirect(path(l, t));
  const c = histCopy(l, t), base = publicBase(), h = splitHistory(t), a = histFacts(t, l), faq = c.faq(a);
  await markPageView('split_history', l);
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: [[c.nextT(a), c.next(a)] as [string, string], ...faq].map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` }, { '@type': 'ListItem', position: 2, name: SPLIT_HUB_COPY[l].h1, item: `${base}${splitHubPath(l)}` }, { '@type': 'ListItem', position: 3, name: c.h1(a), item: `${base}${path(l, t)}` }] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{c.kicker}</div>
      <h1>{c.h1(a)}</h1>
      <p>{c.lead(a)}</p>
      <div className="sh-vs">{c.stats(a).map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>

      <h2>{c.nextT(a)}</h2>
      <p>{c.next(a)}</p>

      {h.past.length > 0 && <><h2>{c.listT}</h2>
        <table>
          <thead><tr><th scope="col">{c.col[0]}</th><th scope="col">{c.col[1]}</th></tr></thead>
          <tbody>{h.past.map((x) => { const after = afterPrice(x); return <tr key={x.date}><td><b className="sh-d">{pastDate(x, l)}</b>{after != null && <small>{c.price(usd(x.before!), usd(after))}</small>}{h.reverse.includes(x) && <small>{c.rev}</small>}</td><td>{ratioText(x.ratio, l)}</td></tr>; })}</tbody>
        </table></>}
      <p className="note">{c.note(a)}</p>

      <div className="mv-app">
        <b>{c.appT(a)}</b>
        <a href={`${base}/app?from=seo_split_${t.toLowerCase().replace('.', '')}&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <div className="mv-more" style={{ marginTop: 28 }}>
        <a href={splitHubPath(l)}>{SPLIT_HUB_COPY[l].h1}</a>
        <a href={`/${l}/stock-splits-2027`}>{c.all}</a>
        {isEarningsPageTicker(t) && <a href={earningsPath(l, t)}>{{ en: `${a.name} earnings date`, ko: `${a.name} 실적 발표일`, ja: `${a.name}の決算発表日` }[l]}</a>}
      </div>
      <h2>{c.others}</h2>
      <div className="sh-o">{SPLIT_TICKERS.filter((x) => x !== t).map((x) => <a key={x} href={path(l, x)}>{bareName(x, l)}</a>)}</div>
      <WhyAppBar l={l} from={`seo_split_${t.toLowerCase().replace('.', '')}`} />
      <footer>{c.disc}</footer>
    </main>
  );
}
