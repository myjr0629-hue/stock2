import { splitLink, splitPath } from '@/lib/seo/splitHistory';
import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { ANT_COPY } from '@/lib/seo/antLockup';
import { CES_COPY } from '@/lib/seo/ces';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { MY_COPY } from '@/lib/seo/my2026';
import { stockYear } from '@/lib/seo/yearReturns';
import { notFound, permanentRedirect } from 'next/navigation';
import { WhyShareCta } from '@/components/share/WhyShareCta';
import { WhyPage, type Questions } from '@/components/seo/WhyPage';
import { toLoc, type Loc } from '@/lib/earningsWeek';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { buildEarningsPageView, earningsPath, EP_COPY, isEarningsPageTicker, longDate } from '@/lib/seo/earningsPage';
import { earningsSymbol, noReasonText, percent, recentMove, timeET, WHY_COPY, whyHeading, whyMetadata, whyPath } from '@/lib/seo/whyPage';
import { MARKET_COPY, reasonContext, withMarketReason } from '@/lib/seo/whyMarket';
import { readWhyMarket } from '@/services/whyMarketService';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import { whyFits } from '@/lib/app/watchlistAiLine';
import { readMoveContexts } from '@/services/watchlistMovePublic';
import { isWhyTicker, readWhyPage, type WhyMove } from '@/services/whyPageService';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
type Props = {
  params: Promise<{ locale: string; symbol: string }>;
  searchParams: Promise<{ from?: string | string[]; via?: string | string[] }>;
};

async function load({ params }: Props) {
  const { locale, symbol } = await params;
  const l = toLoc(locale), ticker = canonicalShareClass(symbol);
  if (l !== locale || !/^[a-zA-Z]+(?:[.-][a-zA-Z])?$/.test(symbol) || !isWhyTicker(ticker)) notFound();
  if (symbol !== ticker) permanentRedirect(whyPath(l, ticker));
  const view = await readWhyPage(ticker);
  // 종목 자체의 이유가 아직 없으면 같은 방향으로 움직인 시장의 확인된 이유를 잇는다. 늦으면 원래 화면 그대로
  const tape = view.current || !view.quote || Math.abs(view.quote.change) < 1 ? null
    : withMarketReason(view, await within(readWhyMarket(), 2500), l);
  return { l, view, tape, heading: tape?.heading ?? whyHeading(view, l) };
}

async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })]);
  } catch { return null; } finally { clearTimeout(timer); }
}

export async function generateMetadata(props: Props) {
  const { l, view, heading } = await load(props);
  return whyMetadata(l, heading, !!view.modified, view.ticker);
}

async function nextEarnings(t: string, l: Loc, now: number) {
  if (!isEarningsPageTicker(t)) return null;
  const snap = await readEarningsPageSnapshot(now);
  const { next, following } = buildEarningsPageView(t, snap, now);
  const event = next?.phase === 'done' ? following : next;
  return event ? longDate(event.date, l) + ' ET' + (event.dateStatus === 'confirmed' ? '' : EP_COPY[l].estTag) : null;
}

function sources(m: WhyMove, l: Loc) {
  return m.sources.map(({ title, source, publishedAt, url }, i) =>
    <li key={i}>{url ? <a href={url} rel="noreferrer">{title}</a> : title}
      <small>{source} · <time dateTime={publishedAt}>{timeET(Date.parse(publishedAt), l)}</time></small>
    </li>);
}

export default async function WhyTickerPage(props: Props) {
  const { l, view, tape, heading } = await load(props);
  const { current: m, history, quote, ticker, now } = view;
  await markPageView('why_ticker', l);
  const c = WHY_COPY[l], t = earningsSymbol(ticker);
  const { from, via } = await props.searchParams;
  const shared = from === 'share_why';
  const sender = via === 'ios' || via === 'android' || via === 'web' ? via : 'na';
  const label = <>{c.app} →<small>{c.appSub}</small></>;
  const appFrom = from === 'rss_' + l || (l !== 'ko' && from === 'smartnews_' + l)
    ? from : 'why_' + ticker.toLowerCase().replace('.', '_') + '_' + l;
  const next = await nextEarnings(t, l, now);
  // 확인된 이유가 없을 때만 — 업종·시장과 견준 실측 한 줄(앱과 같은 글)
  const measured = m || !quote ? undefined : (await readMoveContexts([ticker], l, now).catch(() => ({} as Awaited<ReturnType<typeof readMoveContexts>>)))[ticker];
  const context = quote && whyFits(measured, quote.session, quote.change, now) ? measured.why : null;
  const comparison = m && [
    m.sector && c.sector + ' ' + m.sector.symbol + ' ' + percent(m.sector.change),
    m.market != null && 'S&P 500 (SPY) ' + percent(m.market),
  ].filter(Boolean).join(' · ');
  const change = quote?.change ?? m?.change;
  const at = quote?.at ?? m?.at;
  const phase = quote?.session ?? m?.session;
  const stamp = phase && at ? c[phase] + ' · ' + timeET(at, l) : '';
  const price = quote ? '$' + quote.price.toFixed(2) + ' ' : '';
  const questions: Questions = [];
  if (change != null) questions.push([c.priceQ, stamp + ' · ' + price + percent(change) + ' (' + c.basis + ')']);
  if (comparison && m) questions.push([c.peerQ, comparison + ' · ' + timeET(m.at, l)]);
  if (next) questions.push([c.earningsQ, next]);

  const quoteBox = change != null && <section className="quote">
    <small>{stamp}</small>
    <div className="number">{price}{percent(change)}</div>
    <small>{c.basis}</small>
    {comparison && <p>{comparison}</p>}
    {context && <p>{context}</p>}
    {m && <small>{c.asOf} · {timeET(m.at, l)}</small>}
  </section>;
  // 제목이 지난 거래일의 이유면 오늘 등락(날짜·시각 포함)과 «오늘은 확인된 이유 없음»을 제목 바로 아래에 둔다
  const past = tape ?? recentMove(view);
  const year = stockYear(ticker, l);
  const top = past && <div style={{ marginBottom: 18 }}>{quoteBox}<p>{noReasonText(view, l)}</p></div>;

  return <WhyPage l={l} ticker={ticker} shareVia={shared ? sender : undefined} heading={heading} modified={view.modified} published={m?.at} top={top} faq={questions.length >= 2 ? questions : []}>
    {!past && quoteBox}
    {tape && <section>
      <small>{reasonContext(tape.reason, l)}</small>
      <small>{tape.reason.sources.map(a => a.source + ' · ' + timeET(Date.parse(a.publishedAt), l)).join(' / ')}</small>
      <small>{MARKET_COPY[l].ai}</small>
      <p><a href={whyPath(l, 'market')}>{MARKET_COPY[l].link}</a></p>
    </section>}
    {shared ? <WhyShareCta locale={l} via={sender}>{label}</WhyShareCta>
      : <a className="cta" href={'/app?from=' + appFrom} rel="nofollow">{label}</a>}
    {m && <section><h2>{c.sources}</h2><ul>{sources(m, l)}</ul></section>}
    {history.length > 0 && <section>
      <h2>{c.history}</h2>
      <ul>{history.map(h => <li key={h.date}>
        <strong>{timeET(h.at, l)} · {c[h.session]} · {percent(h.change)}</strong>
        <p>{h.text[l]}</p>
        <details><summary>{c.sources}</summary><ul>{sources(h, l)}</ul></details>
      </li>)}</ul>
    </section>}
    {year && <section><h2>{year.title}</h2><p>{year.line}</p><a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a></section>}
    {next && <section><h2>{c.next}</h2><a href={earningsPath(l, t)}>{next}</a></section>}
    {['NVDA', 'AMD', 'TSLA', 'INTC', 'QCOM', 'MU'].includes(ticker) && <p><a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a></p>}
    {splitLink(ticker, l) && <p><a href={splitPath(l, ticker)}>{splitLink(ticker, l)}</a></p>}
    <p><a href={averagePricePath(l)}>{AVG_COPY[l].link}</a></p>
    <p><a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a></p>
    {ticker === 'SPCX' && <p><a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a></p>}
    {ticker === 'MSFT' && <p><a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a></p>}
    {ticker === 'ANT' && <p><a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a></p>}
    <p><a href={whyPath(l, WHY_BUSINESS_PATH)}>{WHY_BUSINESS_COPY[l].link}</a></p>
  </WhyPage>;
}
