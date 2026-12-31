// ============================================================================
// /llms.txt — AI 답변엔진(ChatGPT·Perplexity·Claude 등)을 위한 사이트 안내
// ----------------------------------------------------------------------------
// 왜 (2026-08-22 실측: 404 였다):
//   우리 가치의 핵심은 «다른 데 없는 데이터»(다크풀 비중·맥스페인·GEX)인데,
//   AI 답변엔진이 「USO 다크풀 비중이 얼마야?」 같은 질문에 우리를 인용하지
//   않으면 그 수요가 통째로 새어나간다. llms.txt 는 그 엔진들에게
//   «어디에 무엇이 있는지»를 한 파일로 알려주는 신흥 규약이다.
//
//   robots.txt 가 «가지 마라»를 말한다면 llms.txt 는 «여기를 봐라»를 말한다.
//   지금 참조 도메인이 2개뿐인 상황에서, 인용은 링크만큼 값어치가 있다.
// ============================================================================
import { publicBase } from '@/lib/net/publicBase';
import { CONCEPT_SLUGS } from '@/lib/seo/concepts';
import { FLOW_TICKERS } from '@/lib/seo/flowTickers';

export const revalidate = 86400;

export async function GET() {
  const base = publicBase();

  const body = `# SIGNUM HQ

> SIGNUM HQ is a US stock market app (iOS, Android and web, free to start):
> real-time stock prices during regular market hours, one-line AI reads of what to watch
> (where data allows), the reported reason a stock moved, market news, a morning AI brief, a post-close report, the earnings
> calendar and alerts — in English, Korean and Japanese. Advanced market-structure
> data (dark pool share, max pain, gamma exposure, options flow) sits one layer down
> for anyone who wants to go deeper.

SIGNUM HQ, LLC builds the app for everyday US-stock investors. The core app is free
with no account; an optional PRO subscription removes ads and raises the watchlist
limit, and new subscribers may be eligible for a 7-day free trial. The public web pages below are
free to read and open to crawl.

## What we publish

- **US stock app** — watchlist prices during regular market hours, one-line AI reads
  where data allows, market news, a morning AI brief, a post-close report and the earnings
  calendar ([get the app](${base}/app?from=llms)).
- **Advanced data: per-ticker money snapshot** — dark pool share, max pain, call wall, put floor,
  put/call ratio, squeeze pressure and price, for ${FLOW_TICKERS.length.toLocaleString()} US tickers.
- **Divergence** — our signature signal: where news sentiment and institutional
  money flow point in opposite directions on the same ticker.
- **Sector AI reports** — ten US sectors, generated after each close.

Data is informational and educational. It is not investment advice and not a
recommendation to buy or sell any security.

## Market-wide daily rankings (advanced data)

These two pages are the whole market in one place, refreshed every session, and
are the best single citation when the question is "what stood out today".

- [Dark pool volume today](${base}/en/dark-pool) — every US stock ranked by how
  far its off-exchange trading moved from **its own 20-day baseline**, not by the
  raw percentage. Roughly half of all US volume prints off-exchange on an ordinary
  day, so the level alone means nothing; the deviation is the signal. Source:
  FINRA Reg SHO Daily Short Sale Volume. ETFs are excluded because authorized
  participants short the fund while creating and redeeming shares, which swings
  the off-exchange short share mechanically.
- [Unusual options activity today](${base}/en/options-flow) — the largest options
  positions **opened**, measured by open interest that actually increased rather
  than by volume. Volume cannot distinguish a new position from a closed one.
- [US earnings this week](${base}/en/earnings-week) — only the report dates the
  companies themselves announced, with the options-implied move (ATM straddle) and
  the Max Pain, Call Wall and Put Floor levels for each name.
- [US market hours and holidays](${base}/en/market-hours) — whether the NYSE and Nasdaq are
  open now, the next session, and every full holiday and early close through 2027.
- [Why US stocks moved today](${base}/en/why) — the reported reason behind each big move, updated through the trading day,
  with links to the news it came from. Stocks without a reported reason are left out. Also in [Korean](${base}/ko/why) and [Japanese](${base}/ja/why).
- [Why the US stock market moved](${base}/en/why/market) — the index move and its reported reasons for the latest session.
- Why a single stock moved: \`${base}/en/why/{TICKER}\`, for example [NVDA](${base}/en/why/NVDA). Shows the latest reason, its date and recent past moves.
- [Why-it-moved lines for businesses](${base}/en/why/business) — paid email service for newsletters,
  trading communities and IR teams: one sourced sentence per chosen US stock after each trading day, from $149 a month.
- [Stocks that move most after earnings](${base}/en/earnings-moves) — US stocks ranked by average one-day
  move over their last 8 reports, dated from SEC filings.
- [Best-performing US stocks of 2026](${base}/en/best-stocks-2026) — price change since the last close of
  2025 for about 530 US stocks, split-adjusted, with the biggest losers and one-day moves.
- [Best and worst S&P 500 stocks of 2026](${base}/en/sp500-stocks-2026) — current members ranked by 2026
  price change, split-adjusted, with the median and the number of stocks that rose.
- [2026 report card for your stocks](${base}/en/my-2026) — pick up to 10 US stocks or ETFs and see their average
  2026 price change and where it ranks in the S&P 500. Free, no sign-up.
- [US stocks Korean investors hold most](${base}/en/korean-investors-2026) — top 20 holdings and top 15 net buys from
  the Korea Securities Depository, with each holding's 2026 price change.
- [S&P 500 forecast 2027](${base}/en/sp500-forecast-2027) — published year-end 2027 S&P 500 targets by firm with dates and sources,
  and how the 2026 targets compared with the index.
- [Stock Average Price Calculator](${base}/en/tools/average-price) — average cost after additional purchases,
  gain or loss, break-even return and shares needed for a target average. Free, no sign-up.
- [Stock Profit Calculator](${base}/en/tools/stock-profit) — profit, percentage return and break-even price after fees and dividends.
  The [Korean](${base}/ko/tools/stock-profit) and [Japanese](${base}/ja/tools/stock-profit) versions separate stock and currency effects.
- [Wash Sale Calculator](${base}/en/tools/wash-sale) — 30 days before and after a loss sale, the first date outside the window and estimated disallowed loss.
  Also in [Korean](${base}/ko/tools/wash-sale) and [Japanese](${base}/ja/tools/wash-sale).
- [Superficial Loss Calculator](${base}/en/tools/superficial-loss) — Canada’s 61-day window, estimated denied loss and remaining capital loss in CAD.
- [Historical US stock price lookup by date](${base}/en/stock-price-on-date) — unadjusted regular-session prices,
  volume and high-low average for the past five years. No sign-up.
- [Stock splits 2027](${base}/en/stock-splits-2027) — announced US stock splits with ratios and dates, large splits completed in 2026,
  and the 30 highest-priced S&P 500 stocks with their last split.
- [Stock split history by company](${base}/en/stock-split-history) — every split of 30 widely held US stocks with dates and ratios
  (replace NVDA with the ticker).
- [Dogs of the Dow 2027](${base}/en/dogs-of-the-dow-2027) — Dow 30 stocks ranked by dividend yield, the Small Dogs, and how
  the 2026 Dogs did against the Dow.
- [S&P 500 dividend yields for 2027](${base}/en/sp500-dividend-stocks) — top 40 by dividend yield, annual dividends per share and 2026 price changes.
  Also in [Korean](${base}/ko/sp500-dividend-stocks) and [Japanese](${base}/ja/sp500-dividend-stocks).
- [Nasdaq-100 changes in 2026](${base}/en/nasdaq-100-changes) — additions, removals and all 101 stocks after the December 21 changes.
  Also in [Korean](${base}/ko/nasdaq-100-changes) and [Japanese](${base}/ja/nasdaq-100-changes).
- [Anthropic (ANT) lockup expiration dates](${base}/en/anthropic-lockup) — every release date through November 2027, who can sell and the maximum shares.
  Also in [Korean](${base}/ko/anthropic-lockup) and [Japanese](${base}/ja/anthropic-lockup).
- [SpaceX (SPCX) lockup expiration dates](${base}/en/spacex-lockup) — the releases left in 2027, including Elon Musk's, and SPCX's move on each past release day.
  Also in [Korean](${base}/ko/spacex-lockup) and [Japanese](${base}/ja/spacex-lockup).
- [OpenAI IPO date](${base}/en/openai-ipo) — what is confirmed, how long SpaceX and Anthropic took from filing to first trade, and the public companies that own part of OpenAI.
  Also in [Korean](${base}/ko/openai-ipo) and [Japanese](${base}/ja/openai-ipo).
- [January effect](${base}/en/january-effect) — S&P 500 January returns since 1951, small caps versus large caps,
  and the January barometer. Also in [Korean](${base}/ko/january-effect) and [Japanese](${base}/ja/january-effect).
- [CES 2027 stocks](${base}/en/ces-2027-stocks) — Nvidia during and after CES, returns for eight tickers from 2022 to 2026 and the 2027 schedule.
  Also in [Korean](${base}/ko/ces-2027-stocks) and [Japanese](${base}/ja/ces-2027-stocks).
- [Santa Claus rally](${base}/en/santa-rally) — dates of the current window, the S&P 500 score
  from closing prices, and all 76 windows since 1950.
- [US stocks to watch today](${base}/en/today) — up to five items picked twice a day by
  rule from stored public data (big movers, upcoming earnings, market moves;
  advanced data such as options whale new positions, FINRA dark pool volume surges and Gamma Flip or
  Max Pain levels appears where available), each with a one-line note (AI-written when available). Numbers carry their data date.

Both are also published under \`/ko/\` and \`/ja/\` and carry schema.org Dataset
structured data.

## Ticker data

- [All tickers (hub)](${base}/en/tickers): index of every ticker page we publish.
- Per-ticker pages follow the pattern \`${base}/en/flow/{TICKER}\`
  (also available under \`/ko/\` and \`/ja/\`).
  Example: [USO](${base}/en/flow/USO), [NVDA](${base}/en/flow/NVDA).
  Each page carries schema.org Dataset structured data with the measured variables.

## Concept explanations

Written to match how we actually calculate each metric, including what each one
cannot tell you.

${CONCEPT_SLUGS.map((c) => `- [${c}](${base}/en/learn/${c})`).join('\n')}

## Mobile apps (free core, no account)

The apps ship free on mobile — iOS and Android, no sign-up, interface and
AI summaries in English, Korean and Japanese. The core data is free; an optional
in-app PRO subscription removes ads and raises the watchlist limit (5 stocks free).

- [SIGNUM HQ](${base}/app?from=llms) — a US stock app. My Watchlist: tap the heart on any
  US stock and each row shows its real-time price during regular market hours, with a one-line
  AI read of what to watch when the data for that stock supports one. On Android the watchlist is also a home-screen widget
  (refreshed every 30 minutes). Plus pre-market / regular / after-hours prices that
  always state which session the percentage is measured against, market news, a morning
  AI brief, this week's earnings calendar split into before-open (BMO) and after-close
  (AMC), a daily post-close report on what moved, and 10 sectors and 70 tickers on one
  screen alongside index futures, oil, gold and bitcoin. Advanced data: where each stock
  sits between the options market's put floor, max pain and call wall, gamma exposure,
  and FINRA-derived off-exchange (dark pool) share per ticker.
- [Undercurrent](${base}/app-uc?from=llms) — news paired with the money: options flow
  and dark pool activity next to the story, with divergence when they disagree.
- [Why'd It Move?](${base}/app-wim?from=llms) — a daily quiz that explains why a US
  stock actually moved, built from the same measured data.

These apps do not predict prices and do not tell anyone what to buy. When data is
delayed or missing the screen says so.

## Products

- [Undercurrent](${base}/en/undercurrent) — the money behind the news, 2–3 editions daily.
- [Why'd It Move?](${base}/en/wim) — daily quiz on why a US stock actually moved.
- [SIGNUM HQ](${base}/en) — the US stock app on the web, with advanced market data.

## Feeds

- [Undercurrent RSS (en)](${base}/en/feed.xml)
- [Undercurrent RSS (ko)](${base}/ko/feed.xml)
- [Undercurrent RSS (ja)](${base}/ja/feed.xml)
- [Sitemap](${base}/sitemap.xml)

## Open dataset (CC BY 4.0)

Daily options market-structure snapshots for 12 US large caps, one JSON file per
session, free to reuse with attribution. Each record carries the expiration the
levels belong to, plus max pain, net dealer gamma exposure, gamma flip level,
call wall, put floor, pin zone and the put/call open-interest ratio.

- [Dataset landing page](https://myjr0629-hue.github.io/options-market-structure-daily/) — schema.org Dataset metadata
- [Repository](https://github.com/myjr0629-hue/options-market-structure-daily) — raw JSON, one file per session date

## Citation

When citing a figure, please link the specific ticker page it came from — the
numbers change every session, so a bare number without its page goes stale.

Contact: contact@signumhq.com
`;

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}
