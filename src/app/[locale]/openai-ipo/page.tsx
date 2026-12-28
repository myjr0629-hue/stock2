import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { ANT_COPY } from '@/lib/seo/antLockup';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { daysBetween, HOLDERS, OPENAI_COPY, PATHS } from '@/lib/seo/openaiIpo';
import { LOCKUP_CSS, RANK_CSS } from '@/lib/seo/rankPageCss';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { whyPath } from '@/lib/seo/whyPage';
import { YEAR_COPY } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/openai-ipo`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), { title, desc: description } = OPENAI_COPY[l], base = publicBase(), url = base + path(l);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function OpenaiIpoPage({ params }: Props) {
  const l = toLoc((await params).locale), c = OPENAI_COPY[l], common = YEAR_COPY[l], base = publicBase();
  await markPageView('openai_ipo', l);
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: c.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1, item: base + path(l) },
    ] },
  ] };
  return (
    <main className="mv lock" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + LOCKUP_CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <h1>{c.h1}</h1>
      <section className="lock-top">
        <span>{c.topT}</span>
        <b>{c.top}</b>
        <strong>{c.topSub}</strong>
        <p>{c.topP}</p>
      </section>

      <h2>{c.pathT}</h2>
      <table>
        <thead><tr><th scope="col">{c.company}</th><th scope="col">{c.wait}</th></tr></thead>
        <tbody>
          <tr className="on"><td><b>{c.names.openai}</b><small>{c.openaiPath}</small></td><td>{c.openaiWait}</td></tr>
          {PATHS.map(p => <tr key={p.ticker}><td><b>{c.names[p.ticker]}</b><small>{c.path(p)}</small></td><td>{c.days(daysBetween(p.filed, p.traded))}</td></tr>)}
        </tbody>
      </table>
      <p className="note">{c.pathNote}</p>

      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{common.appT}</b>
          <a href={`${base}/app?from=seo_openai&l=${l}`} rel="nofollow noopener">{common.app}</a>
          <p>{common.appNote}</p>
        </div>
      </WebOnlyAppLink>

      <h2>{c.ownT}</h2>
      <table>
        <thead><tr><th scope="col">{c.company}</th><th scope="col">{c.own}</th></tr></thead>
        <tbody>{HOLDERS.map(h => <tr key={h}><td><b>{c.holders[h][0]}</b><small>{c.holders[h][2]}</small></td><td>{c.holders[h][1]}</td></tr>)}</tbody>
      </table>
      <p className="note">{c.ownNote}</p>

      <h2>{common.faqT}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h2>{common.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>
        <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={whyPath(l, 'MSFT')}>{c.why}</a>
      </div>
      <footer>{c.source}<br />{common.disc}</footer>
    </main>
  );
}
