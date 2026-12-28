import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import type { Metadata } from 'next';
import { cache } from 'react';
import { publicBase } from '@/lib/net/publicBase';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { HIST_COPY } from '@/lib/seo/splitHistory';
import { SPLIT_HUB_COPY, splitHubPath } from '@/lib/seo/splitHub';
import { etDateOf } from '@/lib/marketCalendar';
import { stockName } from '@/lib/seo/yearReturns';
import { PRICE_COPY, PRICE_TICKERS, priceDateBounds, priceDatePath, noLaterSplit, priceUsd, splitNote, validatePriceDate } from '@/lib/seo/priceOnDate';
import { readPriceOnDate } from '@/lib/seo/priceOnDateData';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// 한 요청의 입력 범위, 마감 판정, 캐시 만료 기준에 같은 시각을 쓴다.
const requestTime = cache(() => Date.now());

const CSS = `
.pd-form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) auto;gap:12px;align-items:end;margin:20px 0 12px}
.pd-form label{font-size:14px;font-weight:700;min-width:0}
.pd-form input,.pd-form button{display:block;width:100%;min-width:0;max-width:100%;height:48px;padding:0 12px;border:1px solid #A5A8AB;border-radius:10px;background:white;color:#17191E;font:inherit;font-size:16px;margin-top:4px}
.pd-form button{background:#17191E;color:white;border:none;font-weight:750;cursor:pointer;padding:0 20px}
.mv .pd-message{color:#99360B;font-weight:700}
.pd-day{margin-top:14px;border:1px solid #E7E3DA;border-radius:12px;padding:14px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.pd-day header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}
.pd-day time{font-weight:700}
.pd-day strong{font-size:22px}
.pd-day dl{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;border-top:1px solid #E7E3DA;margin:10px 0;padding-top:10px}
.pd-day dt{font-size:13px;color:#55606B}
.pd-day dd{margin:0;font-weight:700}
.mv .pd-day p{font-size:14px}
@media(max-width:640px){.pd-day dl{grid-template-columns:repeat(2,minmax(0,1fr))}.pd-form{grid-template-columns:minmax(0,1fr)}}
`;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), { title, desc: description } = PRICE_COPY[l];
  const base = publicBase(), url = base + priceDatePath(l);
  return {
    title, description,
    robots: { index: Object.keys(await searchParams).length === 0, follow: true },
    alternates: { canonical: url, languages: {
      ...Object.fromEntries(EP_LOCALES.map(x => [x, base + priceDatePath(x)])), 'x-default': base + priceDatePath('en'),
    } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function PriceOnDatePage({ params, searchParams }: Props) {
  const l = toLoc((await params).locale), c = PRICE_COPY[l], h = HIST_COPY[l];
  const q = await searchParams, now = requestTime(), { min, max } = priceDateBounds(now);
  await markPageView('price_date', l);
  const input = q.t !== undefined || q.d !== undefined ? validatePriceDate(q.t, q.d, now) : null;
  const query = typeof input === 'object' ? input : null;
  const result = query ? await readPriceOnDate(query, now) : null;
  const message = typeof input === 'string' ? input : typeof result === 'string' ? result : null;
  const ticker = typeof q.t === 'string' && /^[A-Za-z.-]{1,10}$/.test(q.t) ? q.t.toUpperCase() : '';
  const date = typeof q.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.d) ? q.d : '';
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.h1}</h1>
      <form className="pd-form" method="get" action={priceDatePath(l)}>
        <label>{c.ticker}
          <input name="t" list="pd-tickers" required maxLength={10} placeholder="NVDA" defaultValue={query?.t ?? ticker} />
          <datalist id="pd-tickers">{PRICE_TICKERS.map(t => <option key={t} value={t} label={stockName(t, l)} />)}</datalist>
        </label>
        <label>{c.date}<input name="d" type="date" required min={min} max={max} defaultValue={date} /></label>
        <button type="submit">{c.submit}</button>
      </form>
      {message && <p role="alert" className="pd-message">{c[message]}</p>}
      {query && result && typeof result === 'object' && <section>
        <h2>{stockName(query.t, l)} · {query.d}</h2>
        {result.holiday && <p>{c.holiday}</p>}
        <p>{c.raw}</p>
        {result.rows.map(({ date, quote }) => <article className="pd-day" key={date}>
          <header><time dateTime={date}>{date}</time>
            <strong>{quote ? `${c.close} ${priceUsd(quote.close)}` : c.missing}</strong>
          </header>
          {quote && <>
            <dl>
              <div><dt>{c.open}</dt><dd>{priceUsd(quote.open)}</dd></div>
              <div><dt>{c.high}</dt><dd>{priceUsd(quote.high)}</dd></div>
              <div><dt>{c.low}</dt><dd>{priceUsd(quote.low)}</dd></div>
              <div><dt>{c.volume}</dt><dd>{quote.volume.toLocaleString('en-US')}</dd></div>
              <div><dt>{c.average}</dt><dd>{priceUsd(quote.average)}</dd></div>
            </dl>
            <p>{splitNote(quote.split, l, noLaterSplit(query.t, date, etDateOf(now)))}</p>
          </>}
        </article>)}
      </section>}
      {!input && <p>{c.desc}</p>}
      <h2>{h.faqT}</h2>
      {c.faq.map(([question, answer], i) => <section key={question}>
        <h3>{question}</h3>
        <p>{answer}{i === 2 && <> <a href="https://www.irs.gov/publications/p561">IRS Publication 561</a></>}</p>
      </section>)}
      <h2>{c.how}</h2>
      <p>{c.method}</p>
      <div className="mv-more" style={{ marginTop: 24 }}>
        <a href={splitHubPath(l)}>{SPLIT_HUB_COPY[l].h1}</a>
        <a href={averagePricePath(l)}>{AVG_COPY[l].title}</a>
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
        <a href={washSalePath(l)}>{WASH_COPY[l].link}</a>
      </div>
      <div className="mv-app">
        <b>{c.appT}</b>
        <a href={`${publicBase()}/app?from=seo_price_date&l=${l}`} rel="nofollow noopener">{h.app}</a>
        <p>{h.appNote}</p>
      </div>
    </main>
  );
}
