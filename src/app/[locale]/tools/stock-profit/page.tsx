import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import { calculatorMetadata, calculatorSchema } from '../_shared/calculatorSeo';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { toLoc } from '@/lib/seo/earningsPage';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PRICE_COPY, PRICE_TICKERS, priceDatePath } from '@/lib/seo/priceOnDate';
import { stockName } from '@/lib/seo/yearReturns';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { HIST_COPY } from '@/lib/seo/splitHistory';
import { CALCULATOR_CSS } from '../_shared/calculatorCss';
import Calculator from './Calculator';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props) {
  const l = toLoc((await params).locale);
  return calculatorMetadata(l, PROFIT_COPY[l], stockProfitPath);
}

export default async function StockProfitPage({ params }: Props) {
  const l = toLoc((await params).locale), c = PROFIT_COPY[l], labels = AVG_COPY[l], base = publicBase();
  await markPageView('tools', l);
  const ld = calculatorSchema(l, c, base + stockProfitPath(l));
  const faq = {
    '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: l,
    mainEntity: c.faq.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
  };
  return (
    <main className="mv avg-page" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CALCULATOR_CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.title}</h1>
      <p>{c.desc}</p>
      <Calculator locale={l} tickers={PRICE_TICKERS.map(t => [t, stockName(t, l)])} />
      <h2>{c.how}</h2>
      {c.formulas.map(formula => <p key={formula}>{formula}</p>)}
      <h2>{labels.faqTitle}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h2>{labels.more}</h2>
      <div className="mv-more">
        {l === 'en' && <a href="/en/tools/superficial-loss">Filing in Canada? Superficial loss calculator</a>}
        <a href={averagePricePath(l)}>{labels.link}</a>
        <a href={washSalePath(l)}>{WASH_COPY[l].link}</a>
        <a href={priceDatePath(l)}>{c.dateLink}</a>
        <a href={`/${l}/tools/expected-move`}>{EM_COPY[l].h1}</a>
      </div>
      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{PRICE_COPY[l].appT}</b>
          <a href={`${base}/app?from=seo_profitcalc&l=${l}`} rel="nofollow noopener">{HIST_COPY[l].app}</a>
          <p>{HIST_COPY[l].appNote}</p>
        </div>
      </WebOnlyAppLink>
    </main>
  );
}
