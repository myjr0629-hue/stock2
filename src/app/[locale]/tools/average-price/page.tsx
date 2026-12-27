import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PRICE_COPY, PRICE_TICKERS, priceDatePath } from '@/lib/seo/priceOnDate';
import { stockName } from '@/lib/seo/yearReturns';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { MY_COPY } from '@/lib/seo/my2026';
import { HIST_COPY } from '@/lib/seo/splitHistory';
import Calculator from './Calculator';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), { title, desc: description } = AVG_COPY[l];
  const base = publicBase(), url = base + averagePricePath(l);
  return {
    title, description, robots: INDEX_ROBOTS,
    alternates: { canonical: url, languages: {
      ...Object.fromEntries(EP_LOCALES.map(x => [x, base + averagePricePath(x)])),
      'x-default': base + averagePricePath('en'),
    } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

const CSS = `
.is-app-view .avg-page .mv-app,html.native-app .avg-page .mv-app{display:none}
.mv.avg-page{box-sizing:border-box;width:100%;min-width:0;overflow-wrap:anywhere}
.avg{font-variant-numeric:tabular-nums}
.avg-card,.avg-results{padding:16px;margin-top:14px;border:1px solid #E7E3DA;border-radius:14px}
.avg-card{background:#FAF8F3;display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.avg h2,.avg .note{margin:0}
.avg h2{font-size:17px}
.avg>.note{margin-top:12px}
.avg-pair{display:flex;gap:12px;align-items:end}
.avg label{flex:1 1 0;min-width:0;font-size:14px;font-weight:700}
.avg input,.avg button{min-height:44px;border:1px solid #CFC9BB;color:#17191E;border-radius:10px;background:#fff;font:inherit;font-size:16px;padding:8px 10px}
.avg input{display:block;width:100%;min-width:0;margin-top:4px;text-align:right}
.avg input[list]{text-align:left}
.avg button{cursor:pointer;font-weight:700}
.avg button:disabled{opacity:.6;cursor:default}
.avg :focus-visible{outline:2px solid #C2410C;outline-offset:2px}
.avg input[aria-invalid=true]{border-color:#B93812}
.avg .avg-error{color:#9A3412}
.avg .avg-quote{font-size:14px;text-align:right}
.avg-results strong{display:block;color:#9A3412;font-size:28px;line-height:1.4}
.avg dl{margin:0}
.avg dl div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;border-top:1px solid #E7E3DA;padding-top:8px;margin-top:8px}
.avg dt{font-size:15px;color:#3A424C}
.avg dd{font-weight:750;margin:0 0 0 auto;text-align:right;min-width:0;max-width:100%}
.avg small{display:inline-block;margin-left:8px;max-width:95%;color:#55606B;font-size:14px;font-weight:500}
@media(max-width:440px){.avg-pair{gap:8px}.avg-card,.avg-results{padding:12px}.avg input,.avg button{padding:8px}}
`;

export default async function AveragePricePage({ params }: Props) {
  const l = toLoc((await params).locale), c = AVG_COPY[l], base = publicBase();
  await markPageView('tools', l);
  const ld = {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: c.title, description: c.desc,
    url: base + averagePricePath(l), inLanguage: l, applicationCategory: 'FinanceApplication',
    operatingSystem: 'Any', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
  return (
    <main className="mv avg-page" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.title}</h1>
      <p>{c.desc}</p>
      <Calculator locale={l} tickers={PRICE_TICKERS.map(t => [t, stockName(t, l)])} />
      <h2>{c.caution}</h2>
      <p>{c.risk}</p>
      <h2>{c.faqTitle}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={priceDatePath(l)}>{PRICE_COPY[l].h1}</a>
        <a href={`/${l}/tools/expected-move`}>{EM_COPY[l].h1}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
      </div>
      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{PRICE_COPY[l].appT}</b>
          <a href={`${base}/app?from=seo_avgcalc&l=${l}`} rel="nofollow noopener">{HIST_COPY[l].app}</a>
          <p>{HIST_COPY[l].appNote}</p>
        </div>
      </WebOnlyAppLink>
    </main>
  );
}
