import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { ANT_COPY } from '@/lib/seo/antLockup';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { LOCKUP_CSS, RANK_CSS } from '@/lib/seo/rankPageCss';
import { splitLink, splitPath } from '@/lib/seo/splitHistory';
import { dayMove, DONE, pct1, shares, SPCX_COPY, spcxState, stepLabel } from '@/lib/seo/spcxLockup';
import { longDate } from '@/lib/seo/stockSplits';
import { whyPath } from '@/lib/seo/whyPage';
import { YEAR_COPY } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/spacex-lockup`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), c = SPCX_COPY[l], { next } = spcxState(), title = c.title(next), description = c.desc, base = publicBase(), url = base + path(l);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function SpcxLockupPage({ params }: Props) {
  const l = toLoc((await params).locale), c = SPCX_COPY[l], common = YEAR_COPY[l], base = publicBase(), { left, next } = spcxState();
  await markPageView('spcx_lockup', l);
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
        <span>{c.nextT}</span>
        {next ? <>
          <b className={next.date ? undefined : 'long'}>{stepLabel(next, l)}</b>
          <strong>{c.upTo(shares(next.max, l))}</strong>
          <p>{!next.date && <>{c.undated} </>}{c.lead(next)}</p>
        </> : <b className="long">{c.over}</b>}
      </section>

      {!!left.length && <>
        <h2>{c.leftT}</h2>
        <table>
          <thead><tr><th scope="col">{c.day} · {c.who}</th><th scope="col">{c.max}</th></tr></thead>
          <tbody>{left.map(s => (
            <tr key={s.key} className={s === next ? 'on' : undefined}>
              <td><b>{stepLabel(s, l)}{s === next && <em>{c.next}</em>}</b><small>{c.names[s.key][1]}</small></td>
              <td>{shares(s.max, l)}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="note">{c.dateNote}</p>
      </>}

      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{common.appT}</b>
          <a href={`${base}/app?from=seo_spcxlock&l=${l}`} rel="nofollow noopener">{common.app}</a>
          <p>{common.appNote}</p>
        </div>
      </WebOnlyAppLink>

      <h2>{c.doneT}</h2>
      <table>
        <thead><tr><th scope="col">{c.day} · {c.max}</th><th scope="col">{c.move}</th></tr></thead>
        <tbody>{DONE.map(d => (
          <tr key={d.date}>
            <td><b>{longDate(d.date, l)}{d.earnings && <em>{c.results}</em>}</b><small>{c.upTo(shares(d.max, l))}</small></td>
            <td>{pct1(dayMove(d))}<small>${d.close.toFixed(2)}</small></td>
          </tr>
        ))}</tbody>
      </table>
      <p className="note">{c.doneNote}</p>

      <h2>{common.faqT}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h2>{common.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/earnings/SPCX`}>{c.earnings}</a>
        <a href={whyPath(l, 'SPCX')}>{c.why}</a>
        <a href={splitPath(l, 'SPCX')}>{splitLink('SPCX', l)}</a>
        <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>
        <a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
      </div>
      <footer>{c.source}<br />{common.disc}</footer>
    </main>
  );
}
