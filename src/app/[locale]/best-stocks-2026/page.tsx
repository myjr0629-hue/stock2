// /[locale]/best-stocks-2026 — 「2026년 가장 많이 오른 미국 주식」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { MOVES_COPY } from '@/lib/seo/earningsMoves';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { YEAR_COPY, dayText, moveText, stockName, usd, yearReturns, type DayMove } from '@/lib/seo/yearReturns';

export const dynamic = 'force-dynamic';
const TOP = 30, LOW = 15, DAYS = 10;
const path = (l: string) => `/${l}/best-stocks-2026`;
const Y = yearReturns();
const facts = (l: ReturnType<typeof toLoc>) => {
  const [a, b] = Y.ranks as [typeof Y.ranks[number], typeof Y.ranks[number]], z = Y.ranks[Y.ranks.length - 1]!;
  return {
    n: Y.ranks.length, top: stockName(a.t, l), topPct: moveText(a.pct), second: stockName(b.t, l), secondPct: moveText(b.pct),
    last: stockName(z.t, l), lastPct: moveText(z.pct), spy: moveText(Y.spy), up: Y.up, median: moveText(Y.median), asOf: dayText(Y.asOf, l), full: Y.full,
  };
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const l = toLoc((await params).locale), c = YEAR_COPY[l], base = publicBase(), url = `${base}${path(l)}`, a = facts(l);
  const title = c.title(TOP, a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ', images: [`${base}/og-brand.png`] },
    twitter: { card: 'summary_large_image', title, description, images: [`${base}/og-brand.png`] },
  };
}

export default async function BestStocksPage({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = YEAR_COPY[l], base = publicBase(), a = facts(l);
  await markPageView('best_stocks', l);
  const faq = c.faq(a), size = Y.ranks.length;
  const name = (t: string) => (isEarningsPageTicker(t) ? <a href={earningsPath(l, t)}>{stockName(t, l)}</a> : stockName(t, l));
  const table = (head: [string, string], rows: { t: string; no: number; sub: string; pct: number }[]) => (
    <table>
      <thead><tr><th scope="col" colSpan={2}>{head[0]}</th><th scope="col">{head[1]}</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.t} data-t={r.t}><td className="n">{r.no}</td><td>{name(r.t)}<small>{r.sub}</small></td><td>{moveText(r.pct)}</td></tr>
      ))}</tbody>
    </table>
  );
  const year = (rows: typeof Y.ranks, no: (i: number) => number) => table(c.col, rows.map((r, i) => ({ t: r.t, no: no(i), sub: `${usd(r.from)} → ${usd(r.to)}`, pct: r.pct })));
  const days = (rows: DayMove[]) => table(c.colDay, rows.slice(0, DAYS).map((r, i) => ({ t: r.t, no: i + 1, sub: dayText(r.date, l), pct: r.pct })));
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ItemList', name: c.h1, numberOfItems: TOP, itemListElement: Y.ranks.slice(0, TOP).map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: stockName(r.t, l), ...(isEarningsPageTicker(r.t) ? { url: `${base}${earningsPath(l, r.t)}` } : {}) })) },
    { '@type': 'FAQPage', inLanguage: l, mainEntity: faq.map(([q, x]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: x } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
      { '@type': 'ListItem', position: 2, name: c.h1, item: `${base}${path(l)}` },
    ] },
  ] };
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mv-k">{c.kicker}</div>
      <h1>{c.h1}</h1>
      <p>{c.lead(a)}</p>

      <h2>{c.topT(TOP)}</h2>
      {year(Y.ranks.slice(0, TOP), (i) => i + 1)}
      <p className="note">{c.note(size)}</p>

      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${base}/app?from=seo_best2026&l=${l}`} rel="nofollow noopener">{c.app}</a>
        <p>{c.appNote}</p>
      </div>

      <h2>{c.worstT(LOW)}</h2>
      {year(Y.ranks.slice(-LOW).reverse(), (i) => size - i)}

      <h2>{c.dayUpT}</h2>
      {days(Y.bestDays)}
      <h2>{c.dayDownT}</h2>
      {days(Y.worstDays)}

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/earnings-moves`}>{MOVES_COPY[l].link}</a>
        <a href={earningsPath(l)}>{c.earnings}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
