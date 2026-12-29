// ============================================================================
// /[locale]/earnings/[symbol] — 종목별 «실적 예상 변동폭 vs 실제» 공개 페이지 (2026-11-12)
//   문구·판정은 lib/seo/earningsPage.ts, 읽기는 services/earningsPageService.ts(저장본만 · 공급사 호출 0).
//   색인 기준을 충족하지 못하면 noindex,follow — 사이트맵도 같은 판정(indexableTickers)으로만 싣는다.
// ============================================================================
import { DOG_COPY, isDow30 } from '@/lib/seo/dowDogs';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { ANT_COPY } from '@/lib/seo/antLockup';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { PRICE_COPY, priceDatePath } from '@/lib/seo/priceOnDate';
import { MOVES_COPY } from '@/lib/seo/earningsMoves';
import { PAST_COPY, moveText, pastReports, pastStats } from '@/lib/seo/earningsHistory';
import { splitLink, splitPath } from '@/lib/seo/splitHistory';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { SP500, SP_COPY, YEAR_COPY, stockYear } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { whyLink } from '@/components/seo/WhyLink';
import { SeoStoreLinks } from '@/components/seo/SeoStoreLinks';
import { BANKS, bankLink } from '@/lib/seo/bankEarnings';
import { BIG_TECH, bigTechLink } from '@/lib/seo/bigTechEarnings';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { publicBase } from '@/lib/net/publicBase';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { isFlowTicker } from '@/lib/seo/flowTicker';
import { FLOW_TICKERS } from '@/lib/seo/flowTickers';
import {
  EN_MOVE_FIRST_TICKERS, EP_COPY, EP_LOCALES, actualText, assumedSlot, buildEarningsPageView, earningsAppHref, earningsPath, earningsStickyHref, expectedText, impliedAsOf,
  isDatePage, isEarningsPageTicker, localWhenText, longDate, md, mdName, nameWithTicker, pageSlot, showActualsGuidance, toLoc, type EarningsPageView,
} from '@/lib/seo/earningsPage';
import { fmtEpsUsd, fmtRevUsd } from '@/lib/earnings/earningsBrief';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import type { Loc } from '@/lib/earningsWeek';
import { dateStatusFaq } from '@/lib/seo/earningsDateStatus';
import EarningsAppBar from '@/components/seo/EarningsAppBar';

// (layout 이 headers() 를 읽어 매 요청 동적 렌더다 — 신선도는 서비스의 5분 메모가 정한다)
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ locale: string; symbol: string }> };
const FLOW_SET = new Set<string>(FLOW_TICKERS);

async function load(props: Props): Promise<{ l: Loc; ticker: string; view: EarningsPageView; at: number; nowMs: number }> {
  const { locale, symbol } = await props.params;
  const l = toLoc(locale);
  const raw = decodeURIComponent(String(symbol || ''));
  const ticker = raw.toUpperCase();
  if (!isEarningsPageTicker(ticker)) notFound();
  if (raw !== ticker) permanentRedirect(earningsPath(l, ticker));
  const nowMs = Date.now();
  const snap = await readEarningsPageSnapshot(nowMs);
  return { l, ticker, view: buildEarningsPageView(ticker, snap, nowMs), at: snap.at, nowMs };
}

function metaParts(view: EarningsPageView, l: Loc, nowMs: number) {
  const c = EP_COPY[l];
  const name = nameWithTicker(view.ticker, l);
  const pct = view.implied ? expectedText(view.implied.pct) : null;
  const upcoming = view.next && view.next.phase !== 'done' ? view.next : null;
  // 오늘 이미 나온 발표(«발표됨 · 결과 집계 중») — 같은 날짜를 «다음 발표»로 부르지 않는다
  const reported = view.next && view.next.phase === 'done' ? view.next : null;
  const est = upcoming && upcoming.dateStatus !== 'confirmed' ? c.estTag : '';
  const date = upcoming ? `${mdName(upcoming.date, l)}${l === 'en' ? ', ' + upcoming.date.slice(0, 4) : ''}${est}` : null;
  const shown = upcoming ?? reported;
  const local = shown ? localWhenText(shown, l) : null;
  const last = view.history[0] ?? null;
  const rep = reported ? mdName(reported.date, l) : null;
  // 다가오는 발표의 현지 날짜(장전/장후 또는 공지 시각)를 아는 경우 — «기업명 + 실적 발표 시간 + 현지 시간» 틀(11/16).
  //   지난 발표(reported)·일정 없음·장전/장후 미정은 기존 틀 그대로.
  //   시각 미공지 장후는 정규장 마감(장전은 04:00 ET)이 지나면 실제 발표가 나왔을 수 있어 기존 틀로 돌아간다.
  //   회사 공지 일정인데 장전/장후가 공지에 없으면(공급사 값) 기존 틀(pageSlot).
  const known = upcoming ? pageSlot(upcoming, nowMs) : null;
  // 12/27: 빅테크는 공지 전 시간대가 비어 있다 — 회사가 알린 직전 발표의 장전·장후로 현지 날짜를 «예정»으로 낸다(한국어·일본어만)
  const assumed = upcoming && !known && c.slotAssumed ? assumedSlot(upcoming, nowMs) : null;
  const slot = known ?? assumed;
  const slotLine = slot ? c.slotLine({ name, slot, pct, asOf: impliedAsOf(view.implied, l) }) : null;
  if (slot && slotLine) {
    const title = pct && c.moveFirstTitle && EN_MOVE_FIRST_TICKERS.has(view.ticker)
      ? c.moveFirstTitle({ name, slot, pct }) : c.slotTitle({ name, slot });
    return { title, description: `${slotLine}${l === 'ja' ? '' : ' '}${c.slotDescTail({ last })}`, slotLine, assumedNote: assumed ? c.slotAssumed!(assumed) : null };
  }
  return {
    title: c.metaTitle({ name, pct, date, graded: last ? md(last.date, l) : null, reported: rep }),
    description: c.metaDesc({ name, ticker: view.ticker, pct, date, local, last, reported: rep }),
    slotLine: null as string | null, assumedNote: null as string | null,
  };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { l, ticker, view, nowMs } = await load(props);
  const base = publicBase();
  const url = `${base}${earningsPath(l, ticker)}`;
  const { title, description } = metaParts(view, l, nowMs);
  return {
    title, description,
    robots: view.indexable ? INDEX_ROBOTS : { index: false, follow: true },
    alternates: {
      canonical: url,
      languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${earningsPath(x, ticker)}`])), 'x-default': `${base}${earningsPath('en', ticker)}` },
    },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary', title, description },
  };
}

const CSS = `
.ep{max-width:880px;margin:0 auto;padding:28px 16px 72px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;background:#fff;line-height:1.6;overflow-wrap:anywhere}
.ep *{box-sizing:border-box}
.ep a{color:#075985}
.ep-kicker{font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#C2410C}
.ep-h1{font-size:26px;line-height:1.28;font-weight:900;margin:6px 0 8px}
.ep-lead{font-size:15px;color:#55606B;margin:0 0 18px}
.ep-langs{display:flex;gap:12px;flex-wrap:wrap;font-size:13px;margin:0 0 16px}
.ep-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.ep-card{border:1px solid #E7E3DA;border-radius:14px;padding:14px 16px;background:#FAF8F3;min-width:0}
.ep-card h2{font-size:13px;font-weight:800;color:#55606B;margin:0 0 6px}
.ep-big{display:block;font-size:30px;line-height:1.15;font-weight:900;color:#C2410C;font-variant-numeric:tabular-nums}
.ep-date{display:block;font-size:18px;font-weight:900;line-height:1.35}
.ep-chip{display:inline-block;margin-top:6px;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;border:1px solid #D9D4C8;color:#55606B;background:#fff}
.ep-chip.ok{border-color:#166534;color:#166534}
.ep-card p{margin:6px 0 0;font-size:14px;color:#3F4650}
.ep-card .ep-sub{font-size:12.5px;color:#7C848E}
.ep-card .ep-local{margin:2px 0 0;font-size:14px;font-weight:700;color:#17191E}
.ep-cta{margin:20px 0 6px;background:#17191E;color:#fff;border-radius:14px;padding:14px}
.ep-cta a{display:flex;align-items:center;justify-content:center;min-height:48px;text-align:center;background:#C2410C;color:#fff;text-decoration:none;font-weight:900;font-size:15px;line-height:1.4;border-radius:12px;padding:12px 14px}
.ep-cta p{margin:8px 0 0;text-align:center;font-size:12px;color:#B5BCC6}
.ep-sec{margin-top:30px}
.ep-sec h2{font-size:18px;font-weight:900;margin:0 0 10px}
.ep-sum{font-size:14px;font-weight:700;margin:0 0 10px}
.ep-hist{list-style:none;margin:0;padding:0;border-top:1px solid #E7E3DA}
.ep-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;padding:12px 2px;border-bottom:1px solid #EEE9E0}
.ep-row dt{font-size:11.5px;font-weight:700;color:#8A939E}
.ep-row dd{margin:0;font-size:15px;font-weight:800;font-variant-numeric:tabular-nums}
.ep-row .ep-basis{grid-column:1/-1;font-size:12px;color:#7C848E;font-weight:400}
.ep-badge{display:inline-block;border:1px solid #64748b;border-radius:6px;padding:1px 8px;font-size:13px}
.ep-badge[data-range="within"]{color:#166534;border-color:#166534;background:#f0fdf4}
.ep-badge[data-range="outside"]{color:#9a3412;border-color:#9a3412;background:#fff7ed}
.ep-past{width:100%;border-collapse:collapse;font-size:14px;border-top:1px solid #E7E3DA}
.ep-past th{font-size:11.5px;font-weight:700;color:#8A939E;text-align:left;padding:8px 2px}
.ep-past td{padding:10px 2px;border-top:1px solid #EEE9E0}
.ep-past th:last-child,.ep-past td:last-child{text-align:right;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}
.ep-past td[data-dir="up"]{color:#166534}
.ep-past td[data-dir="down"]{color:#B91C1C}
.ep-note{font-size:12.5px;color:#7C848E;margin:10px 0 0}
.ep-sec dl.ep-read{margin:0}
.ep-read dt{font-size:14px;font-weight:800;margin-top:10px}
.ep-read dd{margin:2px 0 0;font-size:14px;color:#55606B}
.ep-more{display:flex;flex-wrap:wrap;gap:8px}
.ep-more a{font-size:13.5px;font-weight:700;color:#17191E;text-decoration:none;border:1px solid #E7E3DA;border-radius:999px;padding:8px 12px;background:#fff;min-height:40px;display:inline-flex;align-items:center}
.ep-foot{font-size:12px;color:#9AA3AD;margin-top:26px;border-top:1px solid #EEE9E0;padding-top:14px}
.ep-foot p{margin:0 0 4px}
@media (min-width:760px){
  .ep{padding-top:36px}
  .ep-h1{font-size:34px}
  .ep-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ep-row{grid-template-columns:1.1fr 1fr 1fr 1fr}
}
`;

export default async function EarningsTickerPage(props: Props) {
  const { l, ticker, view, at, nowMs } = await load(props);
  const [why] = await Promise.all([whyLink(ticker, l), markPageView('earnings_ticker', l)]);
  const c = EP_COPY[l];
  const base = publicBase();
  const name = nameWithTicker(ticker, l);
  const url = `${base}${earningsPath(l, ticker)}`;
  const { title, description, slotLine, assumedNote } = metaParts(view, l, nowMs);
  const next = view.next;
  const upcoming = next && next.phase !== 'done' ? next : null;
  const pct = view.implied ? expectedText(view.implied.pct) : null;
  const method = view.implied?.basis ? c.moveMethod[view.implied.basis] : null;
  const last = view.history[0] ?? null;
  const released = next?.phase === 'done';
  // 공지 시각이 지난 발표는 upcoming 이 아니다(epPhaseOf) — «발표 시간» 안내도 함께 내려간다
  const timeLine = upcoming ? c.timeLine(upcoming) : null;
  const nextLocal = next ? localWhenText(next, l) : null;
  const dateText = (r: { date: string; dateStatus?: string }) => `${longDate(r.date, l)}${r.dateStatus !== 'confirmed' ? c.estTag : ''}`;
  const following = released ? view.following : null;
  const guidance = showActualsGuidance(ticker);
  const moveUnavailable = guidance ? undefined : c.moveUnavailable;
  const baseFaq = c.faq({
    name, ticker, calendarOk: view.calendarOk, recordsOk: view.recordsOk, packOk: view.packOk, moveUnavailable, nextDate: upcoming ? dateText(upcoming) : null, timeLine, pct, method, last,
    reportedDate: released && next ? longDate(next.date, l) : null, followingDate: following ? dateText(following) : null,
  });
  // 첫 질문(발표일은 언제) 바로 뒤에 «확정됐나요» — 회사 공지 기록이 있는 종목만
  const statusFaq = dateStatusFaq(name, ticker, upcoming, l, nowMs);
  const past = pastReports(ticker, view.history, nowMs);
  const pastC = PAST_COPY[l];
  const stats = past.length ? pastStats(past) : null;
  const faq = [baseFaq[0]!, ...(statusFaq ? [statusFaq] : []), ...baseFaq.slice(1), ...(stats ? [pastC.faq(name, stats)] : [])];
  const beyond = view.history.filter((r) => r.beyond).length;
  const href = earningsAppHref(ticker, l);
  const hasFlow = isFlowTicker(ticker) && FLOW_SET.has(ticker);

  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', '@id': `${url}#page`, name: title, description, url, inLanguage: l,
        isPartOf: { '@type': 'WebSite', name: 'SIGNUM HQ', url: base }, isAccessibleForFree: true,
        dateModified: new Date(at).toISOString(),
      },
      {
        '@type': 'FAQPage', '@id': `${url}#faq`, inLanguage: l,
        mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
          { '@type': 'ListItem', position: 2, name: c.moreHub, item: `${base}${earningsPath(l)}` },
          { '@type': 'ListItem', position: 3, name, item: url },
        ],
      },
    ],
  };

  const yearRow = stockYear(ticker, l);
  const cta = (
    <div className="ep-cta">
      <a href={href} rel="nofollow">{c.cta(guidance ? name : null)} →</a>
      <p>{c.ctaSub}</p>
    </div>
  );

  return (
    <main className="ep" lang={l} data-ticker={ticker} data-indexable={view.indexable ? '1' : '0'}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <div className="ep-kicker">{c.kicker}</div>
      <h1 className="ep-h1">{c.h1(name)}</h1>
      <p className="ep-lead">{slotLine ? `${c.lead(name)}${l === 'ja' ? '' : ' '}${slotLine}` : c.lead(name)}</p>
      {why}
      <nav className="ep-langs" aria-label="language">
        {EP_LOCALES.map((x) => (
          <a key={x} href={earningsPath(x, ticker)} hrefLang={x} aria-current={x === l ? 'page' : undefined}>{{ ko: '한국어', en: 'English', ja: '日本語' }[x]}</a>
        ))}
      </nav>

      <div className="ep-grid">
        <section className="ep-card" aria-labelledby="ep-next" data-next={next?.date ?? ''}>
          <h2 id="ep-next">{released ? c.reportedT : c.nextT}</h2>
          {next ? (
            <>
              <span className="ep-date">{c.when({ date: next.date, hour: next.hour, etTime: next.etTime })}</span>
              {nextLocal && <p className="ep-local">{nextLocal}</p>}
              {assumedNote && <p>{assumedNote}</p>}
              <span className={`ep-chip${next.dateStatus === 'confirmed' ? ' ok' : ''}`}>{next.dateStatus === 'confirmed' ? c.statusConfirmed : c.statusEst}</span>
              {view.showEstimates && (
                <p className="ep-sub">
                  {[
                    next.quarter ? `Q${next.quarter}${next.year ? ` FY${String(next.year).slice(-2)}` : ''}` : isDatePage(ticker) ? '—' : '',
                    `EPS ${fmtEpsUsd(next.epsEstimate)}`,
                    `${{ ko: '매출', ja: '売上', en: 'Rev' }[l]} ${fmtRevUsd(next.revenueEstimate)}`,
                  ].filter(Boolean).join(' · ')}{c.estTag}
                </p>
              )}
              {released && <p>{c.phaseDone}</p>}
              {following && <p className="ep-sub">{c.followingLine(`${c.when({ date: following.date, hour: following.hour, etTime: following.etTime })}${following.dateStatus !== 'confirmed' ? c.estTag : ''}`)}</p>}
            </>
          ) : <p>{view.calendarOk ? c.nextNone : c.nextUnknown}</p>}
        </section>
        <section className="ep-card" aria-labelledby="ep-move" data-implied={view.implied?.pct ?? ''}>
          <h2 id="ep-move">{c.moveT}</h2>
          {view.implied && pct ? (
            <>
              <span className="ep-big">{pct}</span>
              <p>{c.moveValue({ name, pct, released })}</p>
              <p className="ep-sub">{c.moveBasis(view.implied)}</p>
              {method && <p className="ep-sub">{method}</p>}
            </>
          ) : <p>{view.packOk ? moveUnavailable ?? c.moveNone : c.moveUnknown}</p>}
        </section>
      </div>

      {cta}

      {stats && (
        <section className="ep-sec" aria-labelledby="ep-past">
          <h2 id="ep-past">{pastC.title(past.length)}</h2>
          <p className="ep-sum">{pastC.summary(stats, longDate(stats.max.date, l))}</p>
          <table className="ep-past">
            <thead><tr>{pastC.col.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {past.map((r) => (
                <tr key={r.date}>
                  <td>{longDate(r.date, l)}</td>
                  <td>{pastC.hour[r.hour]}</td>
                  <td data-dir={r.pct >= 0.05 ? 'up' : r.pct <= -0.05 ? 'down' : 'flat'}>{moveText(r.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ep-note">{pastC.note}</p>
        </section>
      )}

      {yearRow && (
        <section className="ep-sec" aria-labelledby="ep-year">
          <h2 id="ep-year">{yearRow.title}</h2>
          <p className="ep-sum">{yearRow.line}</p>
          <div className="ep-more"><a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>{SP500.has(ticker) && <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>}<a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a><a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a></div>
        </section>
      )}

      <section className="ep-sec" aria-labelledby="ep-hist">
        <h2 id="ep-hist">{c.histT}</h2>
        {view.history.length ? (
          <>
            <p className="ep-sum">{c.histSummary({ n: view.history.length, beyond })}</p>
            <ul className="ep-hist">
              {view.history.map((r) => (
                <li key={r.date}>
                  <dl className="ep-row" data-date={r.date} data-expected={r.expectedPct} data-actual={r.actualPct}>
                    <div><dt>{c.col.date}</dt><dd>{longDate(r.date, l)}</dd></div>
                    <div><dt>{c.col.expected}</dt><dd>{expectedText(r.expectedPct)}</dd></div>
                    <div><dt>{c.col.actual}</dt><dd>{actualText(r.actualPct, r.expectedPct)}</dd></div>
                    <div><dt>{c.col.result}</dt><dd><span className="ep-badge" data-range={r.beyond ? 'outside' : 'within'}>{r.beyond ? c.outside : c.within}</span></dd></div>
                    <div className="ep-basis">{c.histBasis(r)}</div>
                  </dl>
                </li>
              ))}
            </ul>
            <p className="ep-note">{c.histHorizon}</p>
          </>
        ) : <p>{view.recordsOk ? c.histNone : c.histUnknown}</p>}
      </section>

      <section className="ep-sec" aria-labelledby="ep-read">
        <h2 id="ep-read">{c.readT}</h2>
        <dl className="ep-read">{c.read.map(([t, b]) => <div key={t}><dt>{t}</dt><dd>{b}</dd></div>)}</dl>
      </section>

      <section className="ep-sec" aria-labelledby="ep-faq">
        <h2 id="ep-faq">{c.faqT}</h2>
        <dl className="ep-read">{faq.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
      </section>

      <section className="ep-sec" aria-labelledby="ep-more">
        <h2 id="ep-more">{c.moreT}</h2>
        <div className="ep-more">
          {hasFlow && <a href={`/${l}/flow/${ticker}`}>{c.moreFlow(ticker)}</a>}
          {splitLink(ticker, l) && <a href={splitPath(l, ticker)}>{splitLink(ticker, l)}</a>}
          <a href={earningsPath(l)}>{c.moreHub}</a>
          {isDow30(ticker) && <a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a>}
          {ticker === 'SPCX' && <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>}
          {ticker === 'ANT' && <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>}
          <a href={`/${l}/earnings-week`}>{c.moreWeek}</a>
          {stats && <a href={`/${l}/earnings-moves`}>{MOVES_COPY[l].link}</a>}
          <a href={`/${l}/receipts/earnings`}>{c.moreReceipts}</a>
          <a href={averagePricePath(l)}>{AVG_COPY[l].link}</a>
          <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
          <a href={priceDatePath(l)}>{PRICE_COPY[l].h1}</a>
          <a href={`/${l}/learn/earnings-expected-move`}>{c.moreLearn}</a>
          {(BANKS as readonly string[]).includes(ticker) && bankLink(l) && <a href={`/${l}/learn/bank-earnings-dates`}>{bankLink(l)}</a>}
          {(BIG_TECH as readonly string[]).includes(ticker) && bigTechLink(l) && <a href={`/${l}/learn/big-tech-earnings-dates`}>{bigTechLink(l)}</a>}
        </div>
      </section>

      {cta}

      <SeoStoreLinks locale={l} />
      <EarningsAppBar href={earningsStickyHref(ticker, l)} line={guidance ? c.stickyLine(ticker) : 'SIGNUM HQ'} sub={c.stickySub} button={c.stickyBtn} closeLabel={c.stickyClose} />

      <footer className="ep-foot">
        <p>{c.asOf({ at: new Date(at).toISOString().slice(0, 16).replace('T', ' ') })}</p>
        <p>{c.disc}</p>
      </footer>
    </main>
  );
}
