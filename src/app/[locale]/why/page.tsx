import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import { santaLink } from '@/lib/seo/santaRally';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { SPLIT_COPY } from '@/lib/seo/stockSplits';
import { DOG_COPY } from '@/lib/seo/dowDogs';
import { YEAR_COPY } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { notFound } from 'next/navigation';
import { WhyPage } from '@/components/seo/WhyPage';
import { toLoc } from '@/lib/earningsWeek';
import { CES_COPY } from '@/lib/seo/ces';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { mdName, nameWithTicker } from '@/lib/seo/earningsPage';
import { earningsSymbol, percent, timeET, WHY_COPY, whyMetadata, whyPath } from '@/lib/seo/whyPage';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';
import { MARKET_COPY } from '@/lib/seo/whyMarket';
import { readWhyHub } from '@/services/whyPageService';
import { moveDay } from '@/services/watchlistMovePublic';
import { macroLink } from '@/lib/seo/macroDates2027';
import { HM_COPY } from '@/lib/seo/heatmapPage';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };

async function load({ params }: Props) {
  const { locale } = await params;
  const l = toLoc(locale);
  if (l !== locale) notFound();
  const rows = await readWhyHub();
  const c = WHY_COPY[l], day = rows[0]?.move.date ?? moveDay(Date.now());
  const heading = { title: c.hub + ' · ' + mdName(day, l), description: rows.length ? c.intro : c.empty };
  return { l, rows, heading };
}

export async function generateMetadata(props: Props) {
  const { l, rows, heading } = await load(props);
  return whyMetadata(l, heading, rows.length > 0);
}

export default async function WhyHub(props: Props) {
  const { l, rows, heading } = await load(props);
  await markPageView('why', l);
  return <WhyPage l={l} heading={heading} modified={Math.max(0, ...rows.map(r => r.move.at)) || null}>
    <p><strong><a href={whyPath(l, 'market')}>{MARKET_COPY[l].link}</a></strong></p>
    <ul>{rows.map(({ move: m, change, at }) => <li key={m.ticker}>
      <strong><a href={whyPath(l, m.ticker)}>{nameWithTicker(earningsSymbol(m.ticker), l)}</a> · {percent(change)}</strong>
      <small>{WHY_COPY[l][m.session]} · {timeET(at, l)}</small>
      <p>{m.text[l]}</p>
    </li>)}</ul>
    <p><a href={whyPath(l, WHY_BUSINESS_PATH)}>{WHY_BUSINESS_COPY[l].link}</a></p>
    <p><a href={`/${l}/heatmap`}>{HM_COPY[l].link}</a></p>
    {santaLink(l) && <p><a href={`/${l}/santa-rally`}>{santaLink(l)}</a></p>}
    <p><a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a></p>
    <p><a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a></p>
    <p><a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a></p>
    <p><a href={averagePricePath(l)}>{AVG_COPY[l].title}</a></p>
    <p><a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a></p>
    <p><a href={washSalePath(l)}>{WASH_COPY[l].link}</a></p>
    <p><a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a></p>
    <p><a href={`/${l}/stock-splits-2027`}>{SPLIT_COPY[l].link}</a></p>
    <p><a href={`/${l}/dogs-of-the-dow-2027`}>{DOG_COPY[l].link}</a></p>
    {macroLink(l) && <p><a href={`/${l}/learn/fomc-cpi-jobs-dates-2027`}>{macroLink(l)}</a></p>}
    <a className="cta" href={'/app?from=why_hub_' + l} rel="nofollow">{WHY_COPY[l].app} →<small>{WHY_COPY[l].appSub}</small></a>
  </WhyPage>;
}
