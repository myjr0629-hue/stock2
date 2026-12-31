// 2026년 주가 순위 화면의 공통 틀 — /best-stocks-2026(우리가 다루는 종목 전체)과 /sp500-stocks-2026(S&P 500)이 함께 쓴다. 저장 자료만. (2026-12-27)
import type { Metadata } from 'next';
import type { Loc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, earningsPath, isEarningsPageTicker, toLoc } from '@/lib/seo/earningsPage';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { SPLIT_COPY } from '@/lib/seo/stockSplits';
import { DOG_COPY } from '@/lib/seo/dowDogs';
import { KR_COPY } from '@/lib/seo/koreaHoldings';
import { MY_COPY } from '@/lib/seo/my2026';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { DIVIDEND_COPY } from '@/lib/seo/dividendYields';
import { MOVES_COPY } from '@/lib/seo/earningsMoves';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { ETF_YEAR_COPY, SP500, SP_COPY, YEAR_COPY, dayText, etfYear, moveText, stockName, usd, yearReturns, type DayMove } from '@/lib/seo/yearReturns';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';
import { WhyAppBar } from './WhyAppBar';

const TOP = 30, DAYS = 10;
/** 매그니피센트 7 — S&P 500 순위 화면에만. 순위는 그 화면의 전체 순위 */
const M7 = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META', 'TSLA'];
const M7_COPY: Record<Loc, { t: string; note: (up: number, avg: string) => string }> = {
  en: { t: 'The Magnificent Seven in 2026', note: (up, avg) => `${up} of the 7 are up. Simple average: ${avg}. The number on the left is the rank among the S&P 500 stocks on this page.` },
  ko: { t: '매그니피센트 7의 2026년 성적', note: (up, avg) => `7종목 가운데 ${up}종목이 올랐습니다. 단순 평균은 ${avg}입니다. 왼쪽 숫자는 이 화면의 S&P 500 순위입니다.` },
  ja: { t: 'マグニフィセント・セブンの2026年', note: (up, avg) => `7銘柄のうち${up}銘柄が上昇。単純平均は${avg}です。左の数字はこのページのS&P500内の順位です。` },
};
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
  const m7 = kind === 'sp500' ? Y.ranks.map((r, i) => ({ ...r, no: i + 1 })).filter((r) => M7.includes(r.t)) : [];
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

      {kind === 'all' && <>
        <h2>{ETF_YEAR_COPY[l].t}</h2>
        <table>
          <thead><tr><th scope="col">ETF</th><th scope="col">{c.col[1]}</th></tr></thead>
          <tbody>{etfYear(l).map((r) => <tr key={r.t} data-etf={r.t}><td><b>{r.t}</b> · {r.what}<small>{`${usd(r.from)} → ${usd(r.to)}`}</small></td><td>{moveText(r.pct)}</td></tr>)}</tbody>
        </table>
        <p className="note">{ETF_YEAR_COPY[l].note}</p>
      </>}

      {m7.length > 0 && <>
        <h2>{M7_COPY[l].t}</h2>
        {year(m7, (i) => m7[i]!.no)}
        <p className="note">{M7_COPY[l].note(m7.filter((r) => r.pct > 0).length, moveText(m7.reduce((x, r) => x + r.pct, 0) / m7.length))}</p>
      </>}

      <h2>{c.dayUpT}</h2>
      {days(Y.bestDays)}
      <h2>{c.dayDownT}</h2>
      {days(Y.worstDays)}

      <h2>{c.faqT}</h2>
      {faq.map(([q, x]) => <section key={q}><h3>{q}</h3><p>{x}</p></section>)}

      <h2>{c.more}</h2>
      <div className="mv-more">
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={`/${l}/sp500-dividend-stocks`}>{DIVIDEND_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={pathOf(other, l)}>{KINDS[other].copy[l].link}</a>
        <a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a>
        <a href={`/${l}/stock-splits-2027`}>{SPLIT_COPY[l].link}</a>
        <a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a>
        <a href={`/${l}/korean-investors-2026`}>{KR_COPY[l].link}</a>
        <a href={`/${l}/earnings-moves`}>{MOVES_COPY[l].link}</a>
        <a href={earningsPath(l)}>{c.earnings}</a>
        <a href={`/${l}/why/${WHY_BUSINESS_PATH}`}>{WHY_BUSINESS_COPY[l].linkOut}</a>
      </div>
      <footer>{c.disc}</footer>
      <WhyAppBar l={l} from={K.tag} />
    </main>
  );
}
