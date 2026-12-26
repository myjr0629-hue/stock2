// 2026년 주가 순위 화면의 공통 틀 — /best-stocks-2026(우리가 다루는 종목 전체)과 /sp500-stocks-2026(S&P 500)이 함께 쓴다. 저장 자료만. (2026-12-27)
import type { Metadata } from 'next';
import type { Loc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { MOVES_COPY } from '@/lib/seo/earningsMoves';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SP500, SP_COPY, YEAR_COPY, dayText, moveText, stockName, usd, yearReturns, type DayMove } from '@/lib/seo/yearReturns';

const TOP = 30, DAYS = 10;
const KINDS = {
  all: { slug: 'best-stocks-2026', pv: 'best_stocks', tag: 'seo_best2026', low: 15, copy: YEAR_COPY, y: yearReturns() },
  sp500: { slug: 'sp500-stocks-2026', pv: 'sp500_year', tag: 'seo_sp2026', low: 30, copy: SP_COPY, y: yearReturns(undefined, SP500) },
} as const;
export type YearRankKind = keyof typeof KINDS;
const pathOf = (k: YearRankKind, l: string) => `/${l}/${KINDS[k].slug}`;
const facts = (k: YearRankKind, l: Loc) => {
  const Y = KINDS[k].y;
  const [a, b] = Y.ranks as [typeof Y.ranks[number], typeof Y.ranks[number]], z = Y.ranks[Y.ranks.length - 1]!;
  return {
    n: Y.ranks.length, top: stockName(a.t, l), topPct: moveText(a.pct), second: stockName(b.t, l), secondPct: moveText(b.pct),
    last: stockName(z.t, l), lastPct: moveText(z.pct), spy: moveText(Y.spy), up: Y.up, median: moveText(Y.median), asOf: dayText(Y.asOf, l), full: Y.full,
  };
};

export function yearRankMetadata(k: YearRankKind, locale: string): Metadata {
  const l = toLoc(locale), c = KINDS[k].copy[l], base = publicBase(), path = (x: string) => pathOf(k, x), url = `${base}${path(l)}`, a = facts(k, l);
  const title = c.title(TOP, a), description = c.desc(a);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export async function YearRankPage({ kind, locale }: { kind: YearRankKind; locale: string }) {
  const l = toLoc(locale), K = KINDS[kind], Y = K.y, LOW = K.low, c = K.copy[l], base = publicBase(), a = facts(kind, l);
  await markPageView(K.pv, l);
  const other: YearRankKind = kind === 'all' ? 'sp500' : 'all';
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
      { '@type': 'ListItem', position: 2, name: c.h1, item: `${base}${pathOf(kind, l)}` },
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
        <a href={`${base}/app?from=${K.tag}&l=${l}`} rel="nofollow noopener">{c.app}</a>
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
        <a href={pathOf(other, l)}>{KINDS[other].copy[l].link}</a>
        <a href={`/${l}/earnings-moves`}>{MOVES_COPY[l].link}</a>
        <a href={earningsPath(l)}>{c.earnings}</a>
      </div>
      <footer>{c.disc}</footer>
    </main>
  );
}
