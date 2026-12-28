import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { ANT_COPY, ANT_FILING, EVENTS, FIXED, lockupState, shares } from '@/lib/seo/antLockup';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { LOCKUP_CSS, RANK_CSS } from '@/lib/seo/rankPageCss';
import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { longDate, SPLIT_COPY } from '@/lib/seo/stockSplits';
import { whyPath } from '@/lib/seo/whyPage';
import { YEAR_COPY } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/anthropic-lockup`;
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), c = ANT_COPY[l], { next } = lockupState(), title = c.title(next), description = c.desc(next), base = publicBase(), url = base + path(l);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function AntLockupPage({ params }: Props) {
  const l = toLoc((await params).locale), c = ANT_COPY[l], common = YEAR_COPY[l], base = publicBase(), { today, next } = lockupState();
  await markPageView('ant_lockup', l);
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
        <b>{next ? longDate(next.date, l) : c.none}</b>
        <strong>{c.upTo(shares((next ?? EVENTS[0]).max, l))}</strong>
        <p>{next ? c.lead(next) : c.noneSub}</p>
      </section>

      <h2>{c.fixedT}</h2>
      <table>
        <thead><tr><th scope="col">{c.day} · {c.who}</th><th scope="col">{c.max}</th></tr></thead>
        <tbody>{FIXED.map(s => (
          <tr key={s.date} className={s === next ? 'on' : s.date < today ? 'past' : undefined}>
            <td><b>{longDate(s.date, l)}{(s === next || s.date < today) && <em>{s === next ? c.next : c.passed}</em>}</b><small>{s.big ? c.holders(s.pct, s.big) : c.staff(s.pct)}</small></td>
            <td>{shares(s.max, l)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="note">{c.dateNote}</p>

      <WebOnlyAppLink>
        <div className="mv-app">
          <b>{common.appT}</b>
          <a href={`${base}/app?from=seo_antlock&l=${l}`} rel="nofollow noopener">{common.app}</a>
          <p>{common.appNote}</p>
        </div>
      </WebOnlyAppLink>

      <h2>{c.eventT}</h2>
      <table>
        <thead><tr><th scope="col">{c.when} · {c.who}</th><th scope="col">{c.max}</th></tr></thead>
        <tbody>{EVENTS.map(s => (
          <tr key={s.key}>
            <td><b>{c.events[s.key][0]}</b><small>{s.latest && <>{c.latest(longDate(s.latest, l))}<br /></>}{c.events[s.key][1]}</small></td>
            <td>{shares(s.max, l)}{s.times > 1 && <small>{c.each(s.times)}</small>}</td>
          </tr>
        ))}</tbody>
      </table>

      <h2>{c.pastT}</h2>
      <p>{c.past}</p>

      <h2>{common.faqT}</h2>
      {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
      <h2>{common.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/earnings/ANT`}>{c.earnings}</a>
        <a href={whyPath(l, 'ANT')}>{c.why}</a>
        <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>
        <a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={`/${l}/stock-splits-2027`}>{SPLIT_COPY[l].link}</a>
      </div>
      <footer className="src">{c.source} <a href={ANT_FILING} rel="nofollow noopener" target="_blank">{c.filing}</a><br />{common.disc}</footer>
    </main>
  );
}
