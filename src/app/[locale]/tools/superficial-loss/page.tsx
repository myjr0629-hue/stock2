import { permanentRedirect } from 'next/navigation';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { etDateOf } from '@/lib/marketCalendar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { HIST_COPY } from '@/lib/seo/splitHistory';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { SUPERFICIAL_COPY as c, superficialLossPath } from '@/lib/seo/superficialLossCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import { CALCULATOR_CSS, LOSS_CSS } from '../_shared/calculatorCss';
import { calculatorMetadata, calculatorSchema } from '../_shared/calculatorSeo';
import Calculator from './Calculator';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };

export function generateMetadata() {
  return calculatorMetadata('en', c, superficialLossPath, ['en']);
}

export default async function SuperficialLossPage({ params }: Props) {
  if ((await params).locale !== 'en') permanentRedirect(superficialLossPath());
  await markPageView('tools', 'en');
  const base = publicBase();
  const ld = calculatorSchema('en', c, base + superficialLossPath());
  ld.offers.priceCurrency = 'CAD';
  const faq = {
    '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: 'en',
    mainEntity: c.faq.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
  };
  return (
    <main className="mv avg-page" lang="en">
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CALCULATOR_CSS + LOSS_CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.title}</h1>
      <p>{c.desc}</p>
      {etDateOf(Date.now()) < '2027-01-01' && <p className="note">
        The last day for tax loss selling on the TSX in 2026 is Wednesday, December 30, for settlement on December 31.
        The TSX is closed on December 28. U.S.-listed shares usually follow the same T+1 schedule, but confirm with your broker.
      </p>}
      <Calculator />
      <section className="wash-how">
        <h2>{c.how}</h2>
        {c.explanations.map(text => <p key={text}>{text}</p>)}
      </section>
      <h2>{AVG_COPY.en.faqTitle}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <p className="note">
        <a href="https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4037/capital-gains.html">CRA T4037</a>
        {' · '}<a href="https://taxinterpretations.com/cra/severed-letters/2004-0073011e5">CRA 2004-0073011E5</a>
      </p>
      <p className="note">{WASH_COPY.en.disclaimer}</p>
      <h2>{AVG_COPY.en.more}</h2>
      <div className="mv-more">
        <a href={washSalePath('en')}>The wash sale rule is a U.S. rule. {WASH_COPY.en.link}</a>
        <a href={stockProfitPath('en')}>{PROFIT_COPY.en.link}</a>
        <a href={averagePricePath('en')}>{AVG_COPY.en.link}</a>
      </div>
      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{WASH_COPY.en.app}</b>
          <a href={`${base}/app?from=seo_superficial&l=en`} rel="nofollow noopener">{HIST_COPY.en.app}</a>
          <p>{HIST_COPY.en.appNote}</p>
        </div>
      </WebOnlyAppLink>
    </main>
  );
}
