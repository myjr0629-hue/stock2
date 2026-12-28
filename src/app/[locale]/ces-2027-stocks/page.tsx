import type { Metadata } from 'next';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { etLastClosedSessionDate } from '@/lib/marketCalendar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { CES_2027, CES_COPY, CES_LIVE, CES_ROWS, cesScore, NVDA } from '@/lib/seo/ces';
import { JANUARY_COPY } from '@/lib/seo/januaryEffect';
import { dateText, MH_LOCALES, mhLoc } from '@/lib/seo/marketHours';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { signed } from '@/lib/seo/santaRally';
import { seasonHistory } from '@/lib/seo/seasonHistory';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/ces-2027-stocks`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = mhLoc((await params).locale), c = CES_COPY[l], base = publicBase(), url = base + path(l);
  const title = c.title, description = c.answer + (l === 'ja' ? '' : ' ') + c.peers;
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(MH_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

const CSS = `
.mv.ces{box-sizing:border-box;width:100%;min-width:0}
.ces-now{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px}
.ces-now strong{display:block;font-size:21px;font-weight:900;line-height:1.35}
.ces-now p,.ces p+p{margin-top:6px}
.ces-scroll{max-width:100%;overflow-x:auto}
.ces table{font-size:14px;font-variant-numeric:tabular-nums}
.ces td{white-space:nowrap}
.ces td small{display:block;font-size:11px;color:#6B7280}
.ces :is(th,td):not(:first-child){text-align:right;padding-left:6px}
.ces td:last-child{font-size:14px;font-weight:inherit}
.ces .note a{color:inherit;text-decoration:underline}
`;
const pct = (value: number, year?: number) => <td key={year} style={{ color: value < 0 ? '#C2410C' : '#2F7D5B' }}>{signed(value, 1)}</td>;

export default async function CesPage({ params }: Props) {
  const l = mhLoc((await params).locale), c = CES_COPY[l], jan = JANUARY_COPY[l], base = publicBase();
  await markPageView('ces', l);
  const closed = etLastClosedSessionDate();
  const histories = closed < CES_2027.open ? [] : await Promise.all(CES_LIVE.map(t => seasonHistory(t, CES_2027, closed)));
  const score = cesScore(closed, histories);
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: c.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1, item: base + path(l) },
    ] },
  ] };
  return <main className="mv ces" lang={l} data-state={score.state}>
    <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
    <h1>{c.h1}</h1>
    <div className="ces-now"><strong>{c.answer}</strong><p>{c.peers}</p></div>
    <h2>{c.table}</h2>
    <div className="ces-scroll"><table>
      <thead><tr>
        <th scope="col">{c.ticker}</th>
        {NVDA.returns.map(r => <th key={r.year} scope="col">{r.year}</th>)}
      </tr></thead>
      <tbody>{CES_ROWS.map(row => <tr key={row.ticker}>
        <td>{row.ticker}<small>▲{row.up} ▼{row.down}</small></td>
        {row.returns.map(r => pct(r.show, r.year))}
      </tr>)}</tbody>
    </table></div>
    <p className="note">{c.note}</p>
    <h2>{c.nvda}</h2>
    <div className="ces-scroll"><table>
      <thead><tr>{[jan.year, c.open, c.show, c.after].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{NVDA.returns.map(r => <tr key={r.year}><td>{r.year}</td>{pct(r.open)}{pct(r.show)}{pct(r.after)}</tr>)}</tbody>
    </table></div>
    <h2>{c.schedule}</h2>
    <p>{c.dates}</p><p>{c.sessions}</p><p>{c.keynotes}</p>
    <p className="note">
      <a href="https://www.ces.tech/about-ces/about-ces/">{c.sources}</a> · <a href="https://www.ces.tech/keynote">CES Keynotes</a> · <a href="https://www.nvidia.com/en-us/events/ces/">NVIDIA at CES 2027</a>
    </p>
    {score.state === 'before' ? <p className="note">{c.before}</p> : score.date && score.rows.length > 0 && <>
      <h2>{c[score.state]}</h2>
      <table className="ces-live"><tbody>{score.rows.map(r => <tr key={r.ticker}><td>{r.ticker}</td>{pct(r.pct)}</tr>)}</tbody></table>
      <p className="note">{c.range(dateText(score.date, l))}</p>
    </>}
    <h2>{jan.faqT}</h2>
    {c.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{a}</p></section>)}
    <WebOnlyAppLink>
      <div className="mv-app">
        <b>{c.appT}</b><a href={`${base}/app?from=seo_ces&l=${l}`} rel="nofollow noopener">{jan.app}</a><p>{c.appNote}</p>
      </div>
    </WebOnlyAppLink>
    <h2>{jan.more}</h2>
    <div className="mv-more">
      {['NVDA', 'AMD', 'TSLA'].map(t => <a key={t} href={`/${l}/why/${t}`}>{c.why(t)}</a>)}
      <a href={`/${l}/january-effect`}>{jan.link}</a>
      <a href={`/${l}/earnings/NVDA`}>{c.earnings}</a>
    </div>
    <footer>{jan.disc}</footer>
  </main>;
}
