import { santaLink } from '@/lib/seo/santaRally';
import { notFound } from 'next/navigation';
import { WhyPage, type Questions } from '@/components/seo/WhyPage';
import { toLoc } from '@/lib/earningsWeek';
import { earningsSymbol, percent, timeET, WHY_COPY, whyMetadata, whyPath } from '@/lib/seo/whyPage';
import { nameWithTicker } from '@/lib/seo/earningsPage';
import { fundName, MARKET_COPY, marketDirection, marketHeading, marketSummary, rankedFunds, reasonContext } from '@/lib/seo/whyMarket';
import { readWhyMarket } from '@/services/whyMarketService';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };

async function load({ params }: Props) {
  const { locale } = await params;
  const l = toLoc(locale);
  if (locale !== l) notFound();
  const v = await readWhyMarket();
  return { l, v, heading: marketHeading(v, l) };
}

export async function generateMetadata(props: Props) {
  const { l, v, heading } = await load(props);
  // 확인된 원인이 없는 날마다 noindex 를 붙이면 구글이 그때 읽고 화면을 통째로 뺀다(영어판이 그렇게 빠졌다).
  // 지수 등락은 매일 있으므로 두 지수 시세가 있으면 검색에 남기고, 설명에 원인 미확인과 등락률을 함께 적는다.
  const known = marketDirection(v.indices) !== 'unknown';
  const meta = v.reason || !known ? heading : { ...heading, description: heading.description + ' ' + marketSummary(v, l) };
  return whyMetadata(l, meta, known, 'market');
}

export default async function WhyMarket(props: Props) {
  const { l, v, heading } = await load(props);
  const c = WHY_COPY[l], m = MARKET_COPY[l];
  const faq: Questions = v.reason ? [[m.link, heading.description], [m.question, marketSummary(v, l)]] : [];
  return <WhyPage l={l} ticker="market" heading={heading} modified={v.modified} published={v.reason?.at} faq={faq}>
    {v.reason && <small style={{ marginBottom: 14 }}>{reasonContext(v.reason, l)}</small>}
    <section className="quote">
      <strong>{m.indices}</strong>
      <small>{c[v.session]} · {c.basis}</small>
      <table style={{ width: '100%', fontSize: 14, marginTop: 8 }} aria-label={m.indices}>
        <tbody>{v.indices.filter(f => f.quote || !v.indices.some(i => i.quote)).map(({ ticker, quote }) => <tr key={ticker}>
          <th scope="row" style={{ textAlign: 'left', padding: '5px 6px 5px 0' }}>{fundName(ticker, l)}</th>
          <td style={{ textAlign: 'right' }}>{quote ? percent(quote.change) : m.unavailable}
            {quote && <small>{timeET(quote.at, l)}</small>}</td>
        </tr>)}</tbody>
      </table>
    </section>
    <a className="cta" href={'/app?from=why_market_' + l} rel="nofollow">{c.app} →<small>{c.appSub}</small></a>
    {v.reason && <section><h2>{c.sources}</h2><ul>{v.reason.sources.map(({ source, publishedAt }, i) =>
      <li key={i}>{source} · <time dateTime={publishedAt}>{timeET(Date.parse(publishedAt), l)}</time></li>)}</ul></section>}
    <small>{m.ai}</small>
    {([1, -1] as const).map(sign => {
      const funds = rankedFunds(v, sign);
      return <section key={sign}><h2>{sign > 0 ? m.gain : m.loss}</h2>
        {funds.length ? <ul>{funds.map(({ ticker, quote }) => <li key={ticker}>
          <strong>{fundName(ticker, l)} · {percent(quote.change)}</strong>
          <small>{c[quote.session]} · {timeET(quote.at, l)}</small>
        </li>)}</ul> : <p>{v.sectors.some(f => f.quote) ? m.empty : m.unavailable}</p>}
      </section>;
    })}
    <section><h2>{m.stocks}</h2>
      {v.stocks.length ? <ul>{v.stocks.map(({ move, at, change }) => <li key={move.ticker}>
        <strong><a href={whyPath(l, move.ticker)}>{nameWithTicker(earningsSymbol(move.ticker), l)}</a> · {percent(change)}</strong>
        <small>{c[move.session]} · {timeET(at, l)}</small>
        <p>{move.text[l]}</p>
        <small>{move.sources.map(a => a.source + ' · ' + timeET(Date.parse(a.publishedAt), l)).join(' / ')}</small>
      </li>)}</ul> : <p>{c.empty}</p>}
    </section>
    <p><a href={whyPath(l, WHY_BUSINESS_PATH)}>{WHY_BUSINESS_COPY[l].link}</a></p>
    {santaLink(l) && <p><a href={`/${l}/santa-rally`}>{santaLink(l)}</a></p>}
  </WhyPage>;
}
