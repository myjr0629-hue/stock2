import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { toLoc } from '@/lib/seo/earningsPage';
import { priceDatePath } from '@/lib/seo/priceOnDate';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { HIST_COPY } from '@/lib/seo/splitHistory';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import { CALCULATOR_CSS } from '../_shared/calculatorCss';
import { calculatorMetadata, calculatorSchema } from '../_shared/calculatorSeo';
import Calculator from './Calculator';

type Props = { params: Promise<{ locale: string }> };

const CSS = `
.wash-strip{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:10px 0 18px;text-align:center;font-size:14px;font-weight:700;background:#FAF8F3;border-radius:10px}
.wash-strip div{min-width:0;padding:8px 0;overflow-wrap:anywhere}
.wash-strip div:nth-child(2){background:#FFEDD5;color:#9A3412}
.wash-strip time{display:block;font-size:clamp(12px,3.4vw,15px)}
.mv .wash-status{margin-top:14px}
.avg-results dd b{color:#9A3412;font-size:19px}
.wash-how p+p{margin-top:10px}
.avg-results time{white-space:nowrap}
.mv .note a{text-decoration:underline}
`;

export async function generateMetadata({ params }: Props) {
  const l = toLoc((await params).locale);
  return calculatorMetadata(l, WASH_COPY[l], washSalePath);
}

export default async function WashSalePage({ params }: Props) {
  const l = toLoc((await params).locale), c = WASH_COPY[l], labels = AVG_COPY[l], base = publicBase();
  await markPageView('tools', l);
  const ld = calculatorSchema(l, c, base + washSalePath(l));
  const faq = {
    '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: l,
    mainEntity: c.faq.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
  };
  return (
    <main className="mv avg-page" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CALCULATOR_CSS + CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.title}</h1>
      <p>{c.desc}</p>
      <Calculator locale={l} />
      <section className="wash-how">
        <h2>{c.how}</h2>
        {c.explanations.map(text => <p key={text}>{text}</p>)}
      </section>
      <h2>{labels.faqTitle}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <p className="note">{c.other} <a href="https://www.irs.gov/publications/p550#en_US_2025_publink100010601">IRS Publication 550</a></p>
      <p className="note">{c.disclaimer}</p>
      <h2>{labels.more}</h2>
      <div className="mv-more">
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
        <a href={averagePricePath(l)}>{labels.link}</a>
        <a href={priceDatePath(l)}>{PROFIT_COPY[l].dateLink}</a>
        <a href={`/${l}/market-hours`}>{c.market}</a>
      </div>
      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{c.app}</b>
          <a href={`${base}/app?from=seo_washsale&l=${l}`} rel="nofollow noopener">{HIST_COPY[l].app}</a>
          <p>{HIST_COPY[l].appNote}</p>
        </div>
      </WebOnlyAppLink>
    </main>
  );
}
