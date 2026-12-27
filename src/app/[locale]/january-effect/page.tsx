import type { Metadata } from 'next';
import { unstable_cache } from 'next/cache';
import { WebOnlyAppLink } from '@/components/seo/EarningsAppBar';
import { etLastClosedSessionDate } from '@/lib/marketCalendar';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { DOG_COPY } from '@/lib/seo/dowDogs';
import { closeAt, FIRST_YEAR, JANUARY_COPY, JANUARY_RETURNS, januaryFaq, januaryScore, januarySeason, januaryStats, RUSSELL_RETURNS, type History, type JanuarySeason } from '@/lib/seo/januaryEffect';
import { dateText, MH_LOCALES, mhLoc } from '@/lib/seo/marketHours';
import { MY_COPY } from '@/lib/seo/my2026';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { signed } from '@/lib/seo/santaRally';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { getCloseHistory } from '@/services/intrinioClient';
import annual from '@/data/yearReturns2026.json';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/january-effect`;
const stat = januaryStats(), lastYear = FIRST_YEAR + stat.n - 1;
const recent = RUSSELL_RETURNS.map((small, i) => ({ year: stat.all.start + i, small, sp: JANUARY_RETURNS[stat.all.start + i - FIRST_YEAR] })).slice(-10).reverse();

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = mhLoc((await params).locale), c = JANUARY_COPY[l], base = publicBase(), url = base + path(l);
  const title = c.title(januarySeason(Date.now()).year), description = c.answer;
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(MH_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

// 종가 이력은 20거래일 뒤 밀려난다. 두 경계일의 확정값만 종목·날짜별로 보존하고 결측은 다시 읽는다.
async function history(ticker: 'SPY' | 'IWM', s: JanuarySeason, closed: string): Promise<History> {
  if (closed < s.base) return null;
  let read: Promise<History> | undefined;
  const current = () => read ??= getCloseHistory(ticker).catch(() => null);
  const boundary = async (date: string) => {
    const load = async () => {
      const price = closeAt(await current(), date);
      if (!price) throw new Error('Pending close');
      return price;
    };
    return unstable_cache(load, ['january-close', ticker, date], { revalidate: false })()
      .catch(async () => closeAt(await current(), date));
  };
  // 연간 성적표가 정확히 같은 거래일로 확정된 경우에만 기준 종가로 쓸 수 있다.
  const yearEnd = annual.asOf === s.base ? (ticker === 'SPY' ? annual.spy : annual.etfs?.IWM)?.[1] : undefined;
  const base = yearEnd ?? await boundary(s.base);
  if (!base) return null;
  if (closed >= s.last) {
    const end = await boundary(s.last);
    return end ? { dates: [s.base, s.last], closes: [base, end] } : null;
  }
  const h = await current();
  if (!h || h.dates.length !== h.closes.length) return null;
  if (closeAt(h, s.base) === base) return h;
  return { dates: [s.base, ...h.dates], closes: [base, ...h.closes] };
}

const UP = '#2F7D5B', DOWN = '#C2410C', color = (v: number) => v < 0 ? DOWN : UP;
const CSS = `
.mv.jan{box-sizing:border-box;width:100%;min-width:0}
.jan:lang(ko){overflow-wrap:normal;word-break:keep-all}
.jan .date,.jan .price{white-space:nowrap}
.jan-now{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px}
.jan-now strong{display:block;font-size:21px;font-weight:900;line-height:1.35}
.jan-now p{margin-top:6px}
.jan table{font-size:15px;font-variant-numeric:tabular-nums}
.jan .comparison :is(th,td):nth-child(2){text-align:right}
.jan .comparison td:last-child{font-size:15px}
.jan svg{display:block;width:100%;height:auto}
.jan-key{display:flex;gap:16px;font-size:13px;color:#3A424C;margin-bottom:6px}
.jan-key i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
.jan .months th{width:52px;font-size:14px;padding-left:6px;color:#17191E}
.jan .months td{padding:7px 6px;vertical-align:middle}
.jan .months td:last-child{width:84px;font-size:15px}
.jan .months tr:first-child{background:#FAF8F3;outline:1px solid #E7E3DA}
.jan .months tr:first-child th{color:#C2410C;font-weight:900}
.jan-bar{position:relative;border-left:1px solid #8A8F98;margin-left:30%;height:14px}
.jan-bar i{position:absolute;height:100%;border-radius:2px}
`;

function Chart({ label }: { label: string }) {
  const W = 684, H = 278, step = W / stat.n, y = (v: number) => 150 - 10 * v;
  return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
    {[10, 0].map(v => <g key={v}>
      <line x1={0} x2={W} y1={y(v)} y2={y(v)} stroke={v ? '#E7E3DA' : '#8A8F98'} />
      {v > 0 && <text x={0} y={y(v) - 5} fontSize={24} fill="#66707B">+10%</text>}
    </g>)}
    {JANUARY_RETURNS.map((v, i) => <rect key={i} x={i * step + 1} width={step - 2} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} fill={color(v)}>
      <title>{`${FIRST_YEAR + i} · ${signed(v)}`}</title>
    </rect>)}
    {[FIRST_YEAR, 1970, 1990, 2010, lastYear].map(yr => <text key={yr} x={(yr - FIRST_YEAR + 0.5) * step} y={H - 6} fontSize={24} fill="#66707B"
      textAnchor={yr === FIRST_YEAR ? 'start' : yr === lastYear ? 'end' : 'middle'}>{yr}</text>)}
  </svg>;
}

export default async function JanuaryEffectPage({ params }: Props) {
  const l = mhLoc((await params).locale), c = JANUARY_COPY[l], base = publicBase(), now = Date.now(), s = januarySeason(now);
  await markPageView('january_effect', l);
  const closed = etLastClosedSessionDate(now);
  const [spy, iwm] = await Promise.all([history('SPY', s, closed), history('IWM', s, closed)]);
  const score = januaryScore(s, spy, now, iwm), faq = januaryFaq(l, s);
  const d = (date: string) => dateText(date, l);
  const dates = (text: string) => l === 'ja' ? text.split(/(\d+月\d+日(?:\(.\))?)/).map((part, i) => i % 2 ? <span key={i} className="date">{part}</span> : part) : text;
  const values = [c.count, signed(stat.avg), signed(stat.median), c.rank];
  const month = new Intl.DateTimeFormat(l, { month: 'short', timeZone: 'UTC' });
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1(s.year), item: base + path(l) },
    ] },
  ] };
  return <main className="mv jan" lang={l} data-state={score.state}>
    <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
    <div className="mv-k">S&amp;P 500 · Russell 2000</div>
    <h1>{c.h1(s.year)}</h1>
    <div className="jan-now">
      {'pct' in score ? <>
        <div className="mv-k">{c[score.state]}</div>
        <strong><span className="price">SPY {signed(score.pct)}</span>{score.iwm !== null && <> · <span className="price">IWM {signed(score.iwm)}</span></>}</strong>
        <p>{c.answer}</p>
        <p className="note">{dates(c.range(d(s.base), d(score.date), score.iwm !== null))}</p>
      </> : <>
        <strong>{c.question}</strong><p>{c.answer}</p>
        <p className="note">{score.state === 'pending' ? c.pending : dates(c.before(d(s.days[0])))}</p>
      </>}
    </div>
    <h2>{c.stats}</h2>
    <table><tbody>{c.rows.map((label, i) => <tr key={label}><td>{label}</td><td>{values[i]}</td></tr>)}</tbody></table>
    <h2>{c.chart}</h2>
    <div className="jan-key"><span><i style={{ background: UP }} />{c.up}</span><span><i style={{ background: DOWN }} />{c.down}</span></div>
    <Chart label={c.chart} />
    <p className="note">{c.note}</p>
    <h2>{c.recent}</h2>
    <table className="comparison">
      <thead><tr><th scope="col">{c.year}</th><th scope="col">S&amp;P 500</th><th scope="col">Russell 2000</th></tr></thead>
      <tbody>{recent.map(({ year, sp, small }) => <tr key={year}><td>{year}</td><td style={{ color: color(sp) }}>{signed(sp)}</td><td style={{ color: color(small) }}>{signed(small)}</td></tr>)}</tbody>
    </table>
    <WebOnlyAppLink>
      <div className="mv-app">
        <b>{c.appT}</b><a href={`${base}/app?from=seo_january&l=${l}`} rel="nofollow noopener">{c.app}</a><p>{c.appNote}</p>
      </div>
    </WebOnlyAppLink>
    <h2>{c.months}</h2>
    <table className="months"><tbody>{stat.months.map((v, i) => <tr key={i}>
      <th scope="row">{month.format(Date.UTC(lastYear, i, 1))}</th>
      <td><div className="jan-bar"><i style={{ background: color(v), width: `${Math.abs(v) * 50}%`, [v < 0 ? 'right' : 'left']: v < 0 ? '100%' : 0 }} /></div></td>
      <td style={{ color: color(v) }}>{signed(v)}</td>
    </tr>)}</tbody></table>
    <p className="note">{c.period}</p>
    <h2>{c.faqT}</h2>
    {faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p>{dates(a)}</p></section>)}
    <h2>{c.more}</h2>
    <div className="mv-more">
      <a href={`/${l}/santa-rally`}>{c.santa}</a>
      <a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a>
      <a href={`/${l}/market-hours`}>{c.hours}</a>
      <a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a>
      <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
    </div>
    <footer>{c.disc}</footer>
  </main>;
}
