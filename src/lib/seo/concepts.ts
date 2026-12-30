// ============================================================================
// concepts — /learn/{개념} 설명 페이지의 콘텐츠 원본 (3개국어)
// ----------------------------------------------------------------------------
// 왜 만들었나 (2026-08-22, Bing Keyword Research 실측):
//   `dark pool` 3개월 527노출. 상위 10위는 Investopedia·Wikipedia·FINRA 같은
//   «설명 콘텐츠» + Unusual Whales·Cheddar Flow·darkpoolheatmap 같은 경쟁 도구였다.
//   우리는 이 층에 페이지가 «하나도» 없었다. 티커 페이지의 용어집은 한 줄짜리라
//   경쟁이 안 된다.
//
//   동시에 이 페이지들은 «링크 허브»로도 일한다 — 595개 티커 페이지가 전부
//   여기로 링크하면 개념 페이지가 권위를 모으고, 되돌아오는 링크가 티커 페이지의
//   문맥을 강화한다.
//
// 원칙: 설명은 우리가 «실제로 계산하는 방식»을 쓴다. 일반론만 쓰면 Investopedia 를
//       이길 이유가 없다. 임계값·해석은 우리 화면이 쓰는 것과 같아야 한다.
// ============================================================================

/** code — 그대로 복사해 쓰는 수식(있을 때만) */
export type ConceptSection = { h: string; p: string; code?: string };
export type Concept = {
  slug: string;
  title: string;
  desc: string;
  h1: string;
  lead: string;
  sections: ConceptSection[];
  related: string[];
};

type Loc = 'en' | 'ko' | 'ja';

export const CONCEPT_SLUGS = [
  'dark-pool', 'max-pain', 'gamma-exposure', 'call-wall', 'put-call-ratio', 'options-flow',
  // [2026-09-10] 추가. GSC 실측상 «개념 설명형»이 유일하게 노출이 오르는 형태였고
  //   (/learn/put-call-ratio 157노출), 미결제약정은 우리 화면의 「신규 포지션 감지」가
  //   바로 그 계산인데 설명 페이지가 없었다. 경쟁 도구도 이 구분을 잘 안 쓴다.
  'open-interest', 'earnings-expected-move', 'market-selloff',
  // [2026-12-26] «google sheets earnings date» — GOOGLEFINANCE 에 실적일 항목이 없어 검색하지만 바로 답하는 화면이 없었다.
  'google-sheets-earnings-date',
  // [2026-12-26] «bank earnings january 2027» — 회사가 공지한 날짜 표(lib/seo/bankEarnings). 2월에 4월 실적 문구로 바꾼다.
  'bank-earnings-dates',
  // [2026-12-26] «FOMC 2027 dates»·«CPI release dates 2027»·«2027년 FOMC 일정 한국시간» — 공식 일정표(lib/seo/macroDates2027). 2027년 12월에 2028년으로.
  'fomc-cpi-jobs-dates-2027',
  // [2026-12-26] «options expiration calendar 2027»·«triple witching 2027» — NYSE 2027 거래 달력(lib/seo/macroDates2027). 2027년 12월에 2028년으로.
  'options-expiration-dates-2027',
  // [2026-12-27] «big tech earnings dates january 2027»·«GAFAM 決算 2027年1月 日程» — 저장된 일정으로 만드는 표(lib/seo/bigTechEarnings). 3월에 4월 실적 문구로 바꾼다.
  'big-tech-earnings-dates',
  // [2026-12-30] «gamma squeeze meaning»·«감마 스퀴즈 뜻»·«ガンマスクイーズとは» — 세 언어 모두 자동완성 수요가 있는데 설명 화면이 없었다.
  'gamma-squeeze',
] as const;
export type ConceptSlug = (typeof CONCEPT_SLUGS)[number];

export const CONCEPTS: Record<Loc, Record<ConceptSlug, Concept>> = {
  en: {
    'big-tech-earnings-dates': {
      slug: 'big-tech-earnings-dates',
      title: 'Big Tech Earnings Dates, January–February 2027',
      desc: 'When Apple, Microsoft, Alphabet, Amazon, Meta, Nvidia, Tesla and Netflix report next, which dates are confirmed, and the move options expect.',
      h1: 'Big Tech earnings dates for January and February 2027',
      lead: 'When Apple, Microsoft, Alphabet, Amazon, Meta, Nvidia, Tesla and Netflix report, which dates the companies have confirmed, and how far options expect each stock to move.',
      sections: [
        { h: 'Confirmed or estimated?', p: 'A date is marked confirmed only after the company itself announces it. Until then the table shows the earnings calendar date as an estimate, and it switches to confirmed once the announcement is in. A company can still change its date, so check its investor relations page as well.' },
        { h: 'What time do the results come out?', p: 'If the company has given a time or said before the open or after the close, the table shows that. If it has not announced this report yet, we show the same session as its last report and say so. When a company reports after the close, the first price reaction is in after-hours trading, and the first regular session is the next trading day.' },
        { h: 'How big a move do options expect?', p: 'The expected move is the size of the swing that option prices imply around the report, up or down. It says nothing about direction. Below it is the last report we recorded: the move options expected then, and how the stock actually closed. Tap a company for the details.' },
        { h: 'Why these reports move the whole market', p: 'These companies carry a large weight in the S&P 500 and the Nasdaq 100, so a big reaction in one of them can move the index. What they say about AI spending also affects chip makers and other suppliers.' },
      ],
      related: ['bank-earnings-dates', 'fomc-cpi-jobs-dates-2027', 'earnings-expected-move'],
    },
    'options-expiration-dates-2027': {
      slug: 'options-expiration-dates-2027',
      title: 'Options Expiration Dates 2027 and Triple Witching',
      desc: 'All 12 monthly US stock options expiration dates in 2027 and the four triple witching days, from the NYSE calendar. June moves to Thursday the 17th.',
      h1: 'US options expiration dates for 2027',
      lead: 'Monthly US stock options expire on the third Friday, starting with January 15, 2027. June is the exception: the market is closed on Friday, June 18, so options expire on Thursday, June 17.',
      sections: [
        { h: 'What is triple witching?', p: 'It is the day when stock index futures, stock index options and single-stock options all expire together. In 2027 it falls on March 19, June 17, September 17 and December 17. Trading volume usually jumps, most of all in the last hour.' },
        { h: 'What time do the options expire?', p: 'Expiring stock options trade until the market closes at 4:00 PM ET that day. Contracts that finish in the money by at least one cent are normally exercised automatically, so close any position you do not want to turn into shares.' },
        { h: 'What about weekly options?', p: 'Many large stocks and ETFs also have options that expire every Friday, and a few expire on other days too. The table shows only the monthly contracts, which usually hold the most open interest.' },
        { h: 'Why expiration can affect the stock price', p: 'Market makers who sold options hedge with shares and adjust those hedges as expiration gets closer. Some traders watch max pain, the price where option buyers would lose the most at expiration. It is a reference point and does not predict where the stock will close.' },
      ],
      related: ['max-pain', 'open-interest', 'fomc-cpi-jobs-dates-2027'],
    },
    'fomc-cpi-jobs-dates-2027': {
      slug: 'fomc-cpi-jobs-dates-2027',
      title: '2027 FOMC, CPI and Jobs Report Dates (Official Schedule)',
      desc: 'The 7 rate decisions and 8 FOMC meetings of 2027, with every CPI and jobs report release date, taken from the Federal Reserve and Bureau of Labor Statistics schedules.',
      h1: '2027 FOMC, CPI and jobs report dates',
      lead: 'The Fed\'s first rate decision of 2027 is on Wednesday, January 27. Before it come the December jobs report on Friday, January 8 and the December CPI on Wednesday, January 13. All dates below are from the official Federal Reserve and BLS schedules.',
      sections: [
        { h: 'What time are they released?', p: 'The Fed usually publishes its rate decision at 2:00 PM ET on the second day of the meeting, and the press conference starts at 2:30 PM. CPI and the jobs report come out at 8:30 AM ET, one hour before the US market opens.' },
        { h: 'How many rate decisions are there in 2027?', p: 'Seven. The Fed holds eight meetings, but the one on October 26–27 is a strategy discussion with no rate decision. The Fed changed the calendar on November 12, 2026 and moved the last meeting of the year from December 7–8 to November 16–17, so older calendars still show the wrong dates.' },
        { h: 'Which meetings include new projections?', p: 'March, June, September and November. At those meetings the Fed also publishes its economic projections, including the chart of where each official expects rates to go, known as the dot plot.' },
        { h: 'Why stocks move on these days', p: 'Interest rates affect how much investors will pay for future profits, so a surprise in inflation or hiring can move the whole market within minutes. Growth stocks and small caps often move the most.' },
        { h: 'Can the dates change?', p: 'Yes. The Fed calls each meeting date tentative until the meeting before it, and the BLS can move a release. We checked both schedules on December 26, 2026.' },
      ],
      related: ['bank-earnings-dates', 'big-tech-earnings-dates', 'options-expiration-dates-2027'],
    },
    'bank-earnings-dates': {
      slug: 'bank-earnings-dates',
      title: 'US Bank Earnings Dates, January 2027 (Q4 2026)',
      desc: 'When JPMorgan, Citi, Wells Fargo, Morgan Stanley, Bank of America and Goldman Sachs report Q4 2026, with the move options expect for each. Only dates the banks announced.',
      h1: 'US bank earnings dates for January 2027',
      lead: 'JPMorgan Chase, Citigroup, Wells Fargo and Morgan Stanley all report on Thursday, January 14, 2027. Bank of America follows on Friday, January 15, and Goldman Sachs on Tuesday, January 19. The table lists only dates that each company has announced.',
      sections: [
        { h: 'Why the banks come first', p: 'The large banks close their books quickly, so they open each earnings season. Their results are the first look at how consumers and companies ended the year, and other financial stocks often move with them.' },
        { h: 'What time the results come out', p: 'The big banks publish before the US market opens at 9:30 AM ET, and the call with analysts starts later the same morning. The first price reaction shows up in premarket trading.' },
        { h: 'How big a move do options expect?', p: 'Option prices show how far traders expect a stock to move after the report, up or down. The table shows that figure for each bank when quotes are available, next to what happened after its last report. Tap a bank to see earlier reports.' },
        { h: 'If a bank is not in the table', p: 'Either the company has not announced its date or we have not confirmed it yet. US markets are closed on Monday, January 18 for Martin Luther King Jr. Day, so nothing trades that day. A company can still change its date, so check its investor relations page before you trade.' },
      ],
      related: ['big-tech-earnings-dates', 'earnings-expected-move', 'google-sheets-earnings-date'],
    },
    'google-sheets-earnings-date': {
      slug: 'google-sheets-earnings-date',
      title: 'Google Sheets Earnings Date Formula for US Stocks',
      desc: 'GOOGLEFINANCE has no earnings date field. Paste one formula and each ticker in your sheet links to its next earnings date. No add-on, no script.',
      h1: 'Earnings dates in Google Sheets, with one formula',
      lead: 'GOOGLEFINANCE returns price, P/E and EPS, but it has no field for the next earnings date. This formula puts a link next to every ticker in your sheet, and the link opens that stock’s earnings date.',
      sections: [
        { h: 'Set up the sheet', p: 'Type Ticker in A1, Earnings in B1 and Why it moved in C1. List your tickers from A2 down, for example NVDA, MU and JPM. Lowercase works too.' },
        { h: 'Formula for the earnings date', p: 'Paste this in B2, then copy it down as far as your tickers go. Rows with no ticker stay blank.', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/en/earnings/"&UPPER(TRIM(A2)),"Earnings date"))' },
        { h: 'Formula for why the stock moved', p: 'Paste this in C2 and copy it down. The page gives the reported reason for a recent move with its source, or says that no report was found.', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/en/why/"&UPPER(TRIM(A2)),"Why it moved"))' },
        { h: 'What this formula does not do', p: 'It opens a page. It does not pull the date or the price into the cell. ETFs such as SPY have no earnings page, and some smaller stocks are not covered. Companies can move an earnings date, so check the investor relations page before you trade around it.' },
      ],
      related: ['earnings-expected-move', 'market-selloff'],
    },
    'dark-pool': {
      slug: 'dark-pool',
      title: 'What Is Dark Pool Volume? How to Read Off-Exchange Trading',
      desc: 'Dark pool volume is the share of trading that happens away from public exchanges. Here is what the number means, what counts as high, and how to read it on a specific ticker.',
      h1: 'Dark pool volume, explained',
      lead: 'A dark pool is a private venue where institutions trade without posting their orders to a public order book. The trades still print — they are reported to the tape after execution — but the intent is hidden while the order is being filled.',
      sections: [
        { h: 'Why institutions use them', p: 'A pension fund buying two million shares on a lit exchange would move the price against itself before the order finished. Routing through a dark pool lets the order fill closer to the prevailing price. This is legal, regulated, and routine — roughly 40% of US equity volume executes off-exchange on a normal day.' },
        { h: 'What the percentage actually measures', p: 'Dark pool share is off-exchange volume divided by total volume for that ticker, for that session. It is a ratio, not a direction: a high number tells you size traded quietly, not whether it was buying or selling.' },
        { h: 'How to read it', p: 'Around 40% is ordinary. Sustained readings well above that on a single name mean unusual institutional participation — worth pairing with options positioning to guess at direction. A single high day proves nothing; a run of them alongside a rising call wall is a different story.' },
        { h: 'The honest limitation', p: 'Off-exchange prints do not carry a buy/sell flag you can trust. Anyone selling you a "dark pool buy signal" is inferring direction from data that does not contain it. We show the share and let you combine it with positioning yourself.' },
      ],
      related: ['options-flow', 'max-pain'],
    },
    'max-pain': {
      slug: 'max-pain',
      title: 'What Is Max Pain in Options? Meaning, With a Worked Example',
      desc: 'Max pain is the strike where option holders as a group are paid the least at expiry. Work it out with three strikes, then see why price can drift toward it and when it means nothing.',
      h1: 'Max pain, explained',
      lead: 'Max pain is the price at which the largest total value of open options contracts would expire worthless — the price that inflicts the most "pain" on option buyers as a group.',
      sections: [
        { h: 'How it is calculated', p: 'For every strike, you sum what all open calls and puts would be worth if the stock settled exactly there. The strike where that total payout is smallest is max pain. It is arithmetic over open interest, not a prediction model.' },
        { h: 'A worked example', p: 'Take three strikes: $90, $100 and $110. Open calls are 100, 200 and 300 contracts; open puts are 300, 200 and 100. If the stock settles at $90, the calls pay nothing and the puts pay $400,000 in total (each contract covers 100 shares). At $100, calls and puts together pay $200,000. At $110, the total is $400,000 again. The smallest payout is at $100, so max pain is $100.' },
        { h: 'Why price sometimes drifts toward it', p: 'Market makers who sold those options hedge continuously. As expiry nears and time value collapses, that hedging tends to dampen moves away from the heaviest open interest. The effect is real but weak — it is a gravitational pull, not a rail.' },
        { h: 'When it matters and when it does not', p: 'The pull is strongest in the last days before a monthly expiry on a liquid name with concentrated open interest. It is close to meaningless right after a new cycle opens, or when news is repricing the stock faster than dealers can hedge.' },
        { h: 'How we show it', p: 'We publish max pain next to the current price so the gap is visible at a glance. A wide gap late in an expiry cycle is the setup worth noticing; the same gap on the first day of a cycle usually is not.' },
      ],
      related: ['gamma-exposure', 'call-wall', 'open-interest', 'options-expiration-dates-2027'],
    },
    'gamma-exposure': {
      slug: 'gamma-exposure',
      title: 'What Is Gamma Exposure (GEX)? Dealer Hedging, Explained',
      desc: 'Gamma exposure describes how dealer hedging amplifies or dampens price moves. Here is what positive and negative gamma mean, and where the flip point matters.',
      h1: 'Gamma exposure, explained',
      lead: 'Gamma exposure measures how much dealers must buy or sell as the underlying moves, because of the options they are holding against customers.',
      sections: [
        { h: 'Positive gamma dampens moves', p: 'When dealers are net long gamma, hedging means selling into strength and buying into weakness. That is mechanically stabilising — it compresses realised volatility and tends to produce quiet, range-bound sessions.' },
        { h: 'Negative gamma amplifies them', p: 'When dealers are net short gamma, the hedge runs the other way: they buy as price rises and sell as it falls. The same news produces a bigger move, because hedging pushes in the direction of travel.' },
        { h: 'The gamma flip', p: 'The price where net dealer gamma crosses zero is the flip point. Above it, moves tend to be damped; below it, amplified. It is not a support or resistance level — it is a change in the character of the tape.' },
        { h: 'What it cannot tell you', p: 'Gamma describes how a move is likely to behave, not whether one is coming. It is a volatility regime input, not a directional signal, and anyone presenting it as the latter is overselling it.' },
      ],
      related: ['gamma-squeeze', 'max-pain', 'options-flow'],
    },
    'gamma-squeeze': {
      slug: 'gamma-squeeze',
      title: 'What Is a Gamma Squeeze? How It Differs From a Short Squeeze',
      desc: 'A gamma squeeze is a fast rise fed by option sellers buying shares to hedge calls. See the share math in one example, how it differs from a short squeeze, and how it ends.',
      h1: 'Gamma squeeze, explained',
      lead: 'A gamma squeeze is a fast price rise that feeds on itself. Traders buy a lot of call options, the firms that sold those calls buy shares to protect themselves, and that buying pushes the price up further.',
      sections: [
        { h: 'A worked example', p: 'Say a market maker sells 1,000 call contracts, which cover 100,000 shares. At a delta of 0.30, it holds about 30,000 shares as a hedge. The stock rises and delta moves to 0.50, so it now needs 50,000 shares. It has to buy 20,000 more while the price is already going up. If that buying lifts the price again, delta rises again and the cycle repeats.' },
        { h: 'Gamma squeeze vs. short squeeze', p: 'The forced buyer is different. In a short squeeze, traders who bet against the stock buy shares to close losing positions. In a gamma squeeze, option sellers buy shares to stay hedged, even if they have no view on the stock. The two can happen together, and price alone cannot tell you which one you are seeing.' },
        { h: 'When one is more likely', p: 'Look for heavy call buying in contracts that expire soon, strikes just above the current price, and a stock with few shares changing hands. Dealers also need to be short those calls. If customers are mostly selling calls, dealers hold the other side and their hedging slows the move down.' },
        { h: 'How it ends', p: 'The fuel is new call buying. When it stops, or the calls expire, dealers no longer need the shares they bought and can sell them. The same mechanism then works in reverse, so the drop can be as quick as the rise.' },
        { h: 'Was GameStop in 2021 a gamma squeeze?', p: 'It is the most quoted example, but it is disputed. In its October 2021 report, SEC staff said they found no evidence of a gamma squeeze in GameStop that January, partly because market makers were buying calls overall, not selling them. Some researchers and options analysts disagree with that reading.' },
        { h: 'What you can check', p: 'Net gamma shows whether dealer hedging is likely to slow a move or speed it up. The call wall shows where call positions are heaviest. Neither tells you that a squeeze is coming. Dealer positions are estimated from open interest, because nobody outside those firms sees their books.' },
      ],
      related: ['gamma-exposure', 'call-wall', 'options-flow'],
    },
    'call-wall': {
      slug: 'call-wall',
      title: 'Call Wall and Put Floor: Reading Open Interest Levels',
      desc: 'The call wall and put floor are the strikes with the heaviest call and put open interest near the current price. Here is why they often act as short-term resistance and support, and when they break.',
      h1: 'Call wall and put floor, explained',
      lead: 'The call wall is the strike above the current price (up to 20% higher) carrying the largest call open interest; the put floor is its downside counterpart, the strike below the price (up to 20% lower) with the largest put open interest. They matter because of who is on the other side of those contracts.',
      sections: [
        { h: 'Why a wall acts like resistance', p: 'Dealers short a large block of calls at one strike must hedge by holding shares. As price approaches that strike, the hedge is already largely in place, so further buying pressure meets supply from delta adjustments. The strike behaves like a soft ceiling.' },
        { h: 'Why a floor acts like support', p: 'The mirror image. Heavy put open interest below the price leaves dealers hedged short; as price falls toward the strike, their hedge adjustment becomes buying, which cushions the move.' },
        { h: 'When they break', p: 'These are crowd-positioning levels, not laws. A genuine catalyst — earnings, a rate decision, an unexpected filing — reprices the stock faster than positioning can hold it, and the wall gives way. The level then often flips role.' },
        { h: 'Using them well', p: 'Read them as where the crowd has money at risk, not as a forecast. They are most useful for framing a move that is already happening: knowing that price just cleared the call wall tells you something about who has to adjust next.' },
      ],
      related: ['max-pain', 'gamma-exposure', 'gamma-squeeze'],
    },
    'put-call-ratio': {
      slug: 'put-call-ratio',
      title: 'Put/Call Ratio: What It Measures and How to Read It',
      desc: 'The put/call ratio compares put activity to call activity. Here is the difference between the volume and open-interest versions, and what the thresholds mean.',
      h1: 'Put/call ratio, explained',
      lead: 'The put/call ratio divides put activity by call activity. Below roughly 0.7 leans bullish; above roughly 1.0 leans defensive. The nuance is in which activity you are dividing.',
      sections: [
        { h: 'Volume vs open interest', p: 'The volume ratio uses contracts traded today — it is a snapshot of fresh intent and moves fast. The open-interest ratio uses contracts still outstanding — it is the accumulated standing position and moves slowly. They can disagree, and the disagreement is often the interesting part.' },
        { h: 'Reading the thresholds', p: 'Ratios are relative to the name, not absolute. A ticker whose options crowd is structurally hedge-heavy will sit above 1.0 all year without meaning anything. What matters is today against that name’s own baseline.' },
        { h: 'Why extremes are read as contrarian', p: 'When the ratio hits an extreme, positioning is crowded on one side. Crowded positioning is fragile positioning: the marginal buyer is exhausted, so the move that hurts the most people becomes the easier one.' },
        { h: 'Pairing it with flow', p: 'A ratio tells you the balance; it does not tell you who moved. Reading it alongside where the large premium actually printed is what turns it from trivia into context.' },
      ],
      related: ['options-flow', 'dark-pool', 'open-interest'],
    },
    'options-flow': {
      slug: 'options-flow',
      title: 'What Is Options Flow? Reading Unusual Options Activity',
      desc: 'Options flow is the record of options actually trading. Here is what makes an order unusual, why sweeps matter, and how to avoid the common misreading.',
      h1: 'Options flow, explained',
      lead: 'Options flow is the stream of options orders as they print. Reading it well means separating routine hedging from orders that carry real conviction.',
      sections: [
        { h: 'What makes an order unusual', p: 'Size relative to that contract’s normal activity, premium paid, and whether the order lifted the offer or hit the bid. A large order that pays up across multiple exchanges is a different statement than a passive resting bid that eventually filled.' },
        { h: 'Sweeps versus blocks', p: 'A sweep splits an order across venues to fill immediately, accepting worse prices for speed — that urgency is the signal. A block is negotiated and printed at once, often as part of a hedge or a spread, and carries less directional information.' },
        { h: 'The most common misreading', p: 'A large call buy is not automatically bullish. It may be one leg of a spread, a hedge against a short stock position, or a covered-call roll. Treating every big call print as a bet on upside is the single most common error in reading flow.' },
        { h: 'What we show', p: 'We publish the flow alongside standing positioning — open interest, max pain, walls — so a single print can be read in the context of what was already there. One order rarely means much; one order against a shifting position often does.' },
      ],
      related: ['dark-pool', 'put-call-ratio', 'open-interest'],
    },
    'open-interest': {
      slug: 'open-interest',
      title: 'Open Interest: How to Tell a New Position From a Close-Out',
      desc: 'Open interest counts option contracts still outstanding. When it rises, contracts were created. That single distinction separates a new institutional bet from someone unwinding one.',
      h1: 'Open interest, explained',
      lead: 'Volume counts how many contracts changed hands today. Open interest counts how many are still outstanding after the session settles. Volume can be one trader closing a position; only open interest tells you whether the position now exists.',
      sections: [
        { h: 'What actually creates open interest', p: 'A contract comes into existence only when a buyer opening a position meets a seller opening one. If either side is closing, open interest does not rise. So a strike with enormous volume and flat open interest is churn between existing holders, not accumulation — and it is routinely reported as if it were the opposite.' },
        { h: 'We read the change, not the level', p: 'The level is accumulated history and tells you where the crowd already sits. The change is what happened. Our screens surface the daily open-interest change per strike and convert it to notional, so 1,198 contracts on a $600 name is comparable to 27,189 on a $224 one rather than looking smaller.' },
        { h: 'Reading it against price', p: 'Open interest rising while price rises means new long exposure is being added. Rising while price falls means new short or hedge exposure. Falling in either direction means positions are being unwound, and moves driven by unwinding tend to be less durable than moves driven by new money.' },
        { h: 'The one-day lag is real', p: 'Open interest is published after the session settles, so the change you see was built in an earlier session. Anyone showing you live intraday open interest is showing you an estimate. We label the session the number belongs to rather than implying it is live.' },
      ],
      related: ['options-flow', 'put-call-ratio', 'max-pain'],
    },
    'market-selloff': {
      slug: 'market-selloff',
      title: 'When US stocks sell off: what to check — VIX, the chip index, and expected earnings moves',
      desc: 'Understand VIX, the semiconductor index, and options-implied earnings moves when US stocks sell off.',
      h1: 'When US stocks sell off: what to check — VIX, the chip index, and expected earnings moves',
      lead: 'A broad selloff can make US stock moves hard to put in context. Volatility, semiconductor stocks, and earnings expectations offer different views of the same session, without predicting what comes next.',
      sections: [
        { h: 'VIX and the volatility curve', p: 'VIX measures near-term expected volatility derived from S&P 500 option prices; VIX3M measures expected volatility over a longer horizon. When VIX is above VIX3M, the volatility curve is inverted: options price more near-term volatility than longer-term volatility. Neither reading predicts the market’s direction.' },
        { h: 'Why the chip index can move more', p: 'The Philadelphia Semiconductor Index (SOX) concentrates on chipmakers and semiconductor equipment companies, while the Nasdaq includes a broader mix of businesses. Shared industry demand and concentrated exposures can make SOX move more than the broader Nasdaq, though that will not happen every session.' },
        { h: 'Earnings expectations and the actual reaction', p: 'During a selloff week, uncertainty about the market as well as a company’s report can raise option prices and the pre-report expected move; it does not always rise. In SIGNUM HQ, check the earnings expected move before the report, then compare it with the actual post-report close-to-close reaction in the earnings comparison or selloff briefing when available. The option range runs to expiry, while the actual reaction covers one regular session, so their horizons differ. The range is not a guarantee.' },
        { h: 'An example', p: 'On 2026-11-05, the S&P fell 4.36%, the Nasdaq fell 5.52%, and SOX fell 12.25%; VIX closed at 28.18. This was a semiconductor-led decline. These observations do not establish a cause or predict the next move.' },
      ],
      related: ['earnings-expected-move', 'options-flow'],
    },
    'earnings-expected-move': {
      slug: 'earnings-expected-move',
      title: 'Earnings expected move: how much a US stock may move after its report',
      desc: 'See how an expected move frames a US stock’s earnings reaction, and why the option expiry and one-day reaction are different horizons.',
      h1: 'Earnings expected move: how much a US stock may move after its report',
      lead: 'A US stock can move sharply after earnings. The expected move uses option prices before the report to describe the size of the move the market is pricing, without predicting whether the stock will rise or fall.',
      sections: [
        { h: 'How it is calculated', p: 'Add the prices of an at-the-money (ATM) call and put with the same strike and expiration (an ATM straddle), then divide by the stock price. The result is an approximate percentage range in either direction, not a forecast or a guaranteed boundary.' },
        { h: 'Read the time horizon', p: 'The option price reflects movement through expiration, while the reaction here is one regular session from close to close. These horizons differ. Implied volatility often falls after earnings as uncertainty resolves, which can reduce option prices even when the stock moves.' },
        { h: 'Two real reactions', p: 'For Block (XYZ), the November 3, 2026 after-close report had a ±8.8% expected move, and the November 3 to November 4 close-to-close reaction was +15.3%, outside the range. For Datadog (DDOG), the November 4 before-open report had ±14.5% expected and a November 3 to November 4 reaction of −14.4%, inside. Both estimates used the November 3 session and November 6 expiry.' },
        { h: 'Season context and limits', p: 'Among 29 stored complete company records for announcements from October 13 through November 4, 2026, 22 one-session reactions were within their expected ranges. Missing records are excluded, so this is not the entire earnings universe or a promise about future results. This is information and education, not investment advice or a recommendation.' },
      ],
      related: ['options-flow', 'open-interest'],
    },
  },

  ko: {
    'big-tech-earnings-dates': {
      slug: 'big-tech-earnings-dates',
      title: '빅테크 실적 발표일 2027년 1~2월 (한국 시간)',
      desc: '애플, 마이크로소프트, 알파벳, 아마존, 메타, 엔비디아, 테슬라, 넷플릭스의 다음 실적 발표일을 한국 시간으로. 확정과 예정을 나누고 옵션 예상 변동폭도 함께 봅니다.',
      h1: '2027년 1~2월 빅테크 실적 발표일',
      lead: '애플, 마이크로소프트, 알파벳, 아마존, 메타, 엔비디아, 테슬라, 넷플릭스가 언제 발표하는지 한국 시간으로 모았습니다. 회사가 공지한 날짜와 아직 예정인 날짜를 나눠 표시합니다.',
      sections: [
        { h: '확정과 예정은 어떻게 다른가요?', p: '회사가 직접 날짜를 공지한 경우에만 확정으로 표시합니다. 그 전에는 실적 캘린더의 날짜를 예정으로 보여 주고, 공지가 확인되면 확정으로 바꿉니다. 회사가 날짜를 바꿀 수도 있으니 회사 IR 페이지도 함께 확인하세요.' },
        { h: '한국 시간으로 언제 나오나요?', p: '미국 장 마감 후 발표는 한국 시간으로 다음 날 아침에 나옵니다. 그래서 표의 날짜가 미국 날짜보다 하루 늦습니다. 이번 발표를 아직 공지하지 않은 회사는 지난번과 같은 시간대로 보고 계산했고, 지난번 시간대도 모르면 미국 날짜를 그대로 적었습니다.' },
        { h: '옵션은 얼마나 움직일 것으로 보나요?', p: '예상 변동폭은 실적 발표 전후로 주가가 위나 아래로 얼마나 움직일지 옵션 가격에 담긴 크기입니다. 방향은 알려 주지 않습니다. 그 아래에는 지난 발표 때의 예상과 실제 종가 변동을 적었습니다. 회사를 누르면 자세히 볼 수 있습니다.' },
        { h: '빅테크 실적에 시장 전체가 움직이는 이유', p: 'S&P 500과 나스닥 100에서 차지하는 비중이 커서 한 회사가 크게 움직이면 지수도 함께 흔들립니다. AI 투자 계획은 반도체와 관련 부품 회사 주가에도 영향을 줍니다.' },
      ],
      related: ['bank-earnings-dates', 'fomc-cpi-jobs-dates-2027', 'earnings-expected-move'],
    },
    'options-expiration-dates-2027': {
      slug: 'options-expiration-dates-2027',
      title: '2027년 미국 옵션 만기일·세 마녀의 날 일정',
      desc: '2027년 미국 주식 월물 옵션 만기일 12번과 세 마녀의 날 4번을 한국 시간과 함께 정리했습니다. 뉴욕증권거래소 달력 기준이며 6월은 17일(목)입니다.',
      h1: '2027년 미국 옵션 만기일',
      lead: '미국 주식의 월물 옵션은 매달 셋째 금요일에 만기가 돌아옵니다. 2027년 첫 만기는 1월 15일입니다. 6월만 다릅니다. 셋째 금요일인 18일이 휴장이라 하루 앞선 17일(목)에 만기가 됩니다.',
      sections: [
        { h: '세 마녀의 날은 언제인가요?', p: '주가지수 선물, 주가지수 옵션, 개별 주식 옵션이 한꺼번에 만기를 맞는 날입니다. 2027년에는 3월 19일, 6월 17일, 9월 17일, 12월 17일입니다. 거래량이 평소보다 크게 늘고, 특히 마감 전 한 시간에 몰립니다.' },
        { h: '한국 시간으로 몇 시에 끝나나요?', p: '만기가 된 주식 옵션은 그날 미국 정규장이 끝날 때까지 거래됩니다. 한국 시간으로는 다음 날 새벽 6시, 서머타임에는 새벽 5시입니다. 1센트라도 이익 구간에서 끝난 계약은 보통 자동으로 행사되니, 주식으로 받고 싶지 않다면 그 전에 정리해야 합니다.' },
        { h: '위클리 옵션은요?', p: '대형주와 ETF 상당수는 매주 금요일에 만기가 되는 옵션도 있고, 일부는 다른 요일에도 만기가 있습니다. 표에는 보통 미결제약정이 가장 많이 쌓이는 월물만 실었습니다.' },
        { h: '만기일이 주가에 영향을 주는 이유', p: '옵션을 판 시장조성자는 주식으로 위험을 줄이는데, 만기가 가까워질수록 그 물량을 자주 조정합니다. 옵션 매수자의 손실이 가장 커지는 가격인 맥스페인을 참고하는 투자자도 있습니다. 다만 참고 가격일 뿐 종가를 예측하지는 못합니다.' },
      ],
      related: ['max-pain', 'open-interest', 'fomc-cpi-jobs-dates-2027'],
    },
    'fomc-cpi-jobs-dates-2027': {
      slug: 'fomc-cpi-jobs-dates-2027',
      title: '2027년 FOMC 일정·미국 CPI·고용 발표일 (한국 시간)',
      desc: '2027년 FOMC 회의 8번(금리 결정은 7번)과 미국 소비자물가지수(CPI), 고용보고서 발표일을 한국 시간으로 정리했습니다. 미국 연준과 노동통계국 공식 일정 기준입니다.',
      h1: '2027년 FOMC·CPI·고용보고서 일정',
      lead: '2027년 첫 금리 결정은 한국 시간 1월 28일(목) 새벽 4시에 나옵니다. 그 전에 12월 고용보고서가 1월 8일(금), 12월 소비자물가지수가 1월 13일(수) 밤 10시 30분에 발표됩니다. 모두 미국 연준과 노동통계국의 공식 일정입니다.',
      sections: [
        { h: '한국 시간으로 몇 시인가요?', p: '금리 결정은 보통 회의 이틀째 미국 동부 시간 오후 2시에 나옵니다. 한국 시간으로는 다음 날 새벽 4시, 서머타임 기간(2027년 3월 14일~11월 6일)에는 새벽 3시입니다. 물가와 고용은 밤 10시 30분, 서머타임에는 밤 9시 30분에 나옵니다.' },
        { h: '2027년에 금리 결정은 몇 번인가요?', p: '7번입니다. 회의는 8번 열리지만 10월 26~27일은 전략을 논의하는 자리라 금리를 결정하지 않습니다. 연준이 2026년 11월 12일에 일정을 바꾸면서 마지막 회의도 12월 7~8일에서 11월 16~17일로 옮겼습니다. 예전 달력에는 바뀌기 전 날짜가 남아 있을 수 있습니다.' },
        { h: '점도표가 나오는 회의는?', p: '3월, 6월, 9월, 11월입니다. 이때 연준 위원들이 앞으로 금리를 어떻게 보는지 담은 점도표와 경제전망을 함께 발표합니다.' },
        { h: '이날 주가가 크게 움직이는 이유', p: '금리는 투자자가 기업의 미래 이익에 얼마를 낼지를 바꿉니다. 물가나 고용이 예상과 다르면 몇 분 안에 시장 전체가 움직이기도 하고, 성장주와 소형주가 더 크게 흔들리는 일이 많습니다.' },
        { h: '날짜가 바뀔 수도 있나요?', p: '네. 연준은 직전 회의에서 확정하기 전까지 날짜를 잠정 일정으로 두고, 노동통계국도 발표일을 옮길 수 있습니다. 두 곳의 일정은 2026년 12월 26일에 확인했습니다.' },
      ],
      related: ['bank-earnings-dates', 'big-tech-earnings-dates', 'options-expiration-dates-2027'],
    },
    'bank-earnings-dates': {
      slug: 'bank-earnings-dates',
      title: '미국 은행주 실적 발표일 2027년 1월 (4분기)',
      desc: 'JP모간, 씨티, 웰스파고, 모간스탠리, 뱅크오브아메리카, 골드만삭스의 2026년 4분기 실적 발표일과 한국 시간, 은행별 옵션 예상 변동폭. 회사가 공지한 날짜만 실었습니다.',
      h1: '2027년 1월 미국 은행주 실적 발표일',
      lead: 'JP모간체이스, 씨티그룹, 웰스파고, 모간스탠리가 1월 14일(목)에 함께 발표합니다. 뱅크오브아메리카는 15일(금), 골드만삭스는 19일(화)입니다. 표에는 회사가 직접 공지한 날짜만 있습니다.',
      sections: [
        { h: '은행이 먼저 발표하는 이유', p: '대형 은행은 결산이 빨라 실적 시즌을 엽니다. 연말 소비와 기업 자금 사정을 가장 먼저 보여 주는 숫자라서 다른 금융주도 함께 움직이는 일이 많습니다.' },
        { h: '한국 시간으로 몇 시에 나오나요?', p: '대형 은행은 미국 정규장이 열리기 전에 발표합니다. 1월에는 정규장이 한국 시간 23:30에 열리므로 그날 저녁에 숫자가 나오고, 첫 반응은 프리마켓에서 보입니다.' },
        { h: '옵션은 얼마나 움직일 것으로 보나요?', p: '옵션 가격에는 발표 뒤 주가가 위나 아래로 얼마나 움직일지에 대한 예상이 들어 있습니다. 표에는 호가가 있을 때 은행별 예상 변동폭과 지난 발표 결과를 함께 적었습니다. 은행을 누르면 그 전 발표들도 볼 수 있습니다.' },
        { h: '표에 없는 은행은', p: '회사가 아직 날짜를 공지하지 않았거나 저희가 확인하지 못한 곳입니다. 1월 18일(월)은 마틴 루서 킹의 날로 미국 증시가 쉽니다. 발표일은 바뀔 수 있으니 매매 전에는 회사 IR 페이지에서도 확인하세요.' },
      ],
      related: ['big-tech-earnings-dates', 'earnings-expected-move', 'google-sheets-earnings-date'],
    },
    'google-sheets-earnings-date': {
      slug: 'google-sheets-earnings-date',
      title: '구글 시트에 미국주식 실적 발표일 넣는 수식',
      desc: 'GOOGLEFINANCE에는 실적 발표일 항목이 없습니다. 수식 하나를 붙여 넣으면 시트의 종목마다 다음 실적 발표일 화면이 열립니다. 부가 기능과 스크립트가 필요 없습니다.',
      h1: '구글 시트에서 미국주식 실적 발표일 바로 열기',
      lead: 'GOOGLEFINANCE 함수는 주가, PER, EPS를 가져오지만 다음 실적 발표일 항목은 없습니다. 아래 수식을 넣으면 종목 옆에 링크가 생기고, 누르면 그 종목의 실적 발표일이 열립니다.',
      sections: [
        { h: '시트 준비', p: 'A1에 종목, B1에 실적 발표일, C1에 움직인 이유라고 적습니다. A2부터 아래로 종목 코드를 적습니다. 예: NVDA, MU, JPM. 소문자로 적어도 됩니다.' },
        { h: '실적 발표일 수식', p: 'B2에 붙여 넣고 종목이 있는 줄까지 아래로 복사합니다. 종목이 없는 줄은 빈칸으로 남습니다.', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/ko/earnings/"&UPPER(TRIM(A2)),"실적 발표일"))' },
        { h: '움직인 이유 수식', p: 'C2에 붙여 넣고 아래로 복사합니다. 최근 움직임을 설명한 보도와 출처가 나오고, 확인된 보도가 없으면 없다고 나옵니다.', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/ko/why/"&UPPER(TRIM(A2)),"이유 보기"))' },
        { h: '이 수식이 하지 않는 것', p: '화면을 여는 링크입니다. 날짜나 주가를 칸 안으로 가져오지는 않습니다. SPY 같은 ETF에는 실적 화면이 없고, 일부 작은 종목은 다루지 않습니다. 발표일은 바뀔 수 있으니 매매 전에는 회사 IR 페이지에서도 확인하세요.' },
      ],
      related: ['earnings-expected-move', 'market-selloff'],
    },
    'dark-pool': {
      slug: 'dark-pool',
      title: '다크풀 비중이란? 장외 거래 읽는 법',
      desc: '다크풀 비중은 공개 거래소 밖에서 체결된 거래의 비율입니다. 이 숫자가 무엇을 뜻하는지, 얼마부터 높은 것인지, 개별 종목에서 어떻게 읽는지 설명합니다.',
      h1: '다크풀 비중, 제대로 읽기',
      lead: '다크풀은 기관이 주문을 공개 호가창에 올리지 않고 거래하는 사설 체결 장소입니다. 거래 자체는 체결 후 테이프에 보고되지만, 주문이 채워지는 동안에는 의도가 드러나지 않습니다.',
      sections: [
        { h: '기관이 쓰는 이유', p: '연기금이 200만 주를 공개 거래소에서 사면 주문이 끝나기도 전에 가격이 자기 자신에게 불리하게 움직입니다. 다크풀로 우회하면 시세에 가깝게 채울 수 있습니다. 합법이고 규제 대상이며, 평범한 날에도 미국 주식 거래량의 약 40%가 장외에서 체결됩니다.' },
        { h: '이 퍼센트가 실제로 재는 것', p: '다크풀 비중은 그 종목의 그 세션에서 «장외 거래량 ÷ 총 거래량» 입니다. 비율이지 방향이 아닙니다 — 숫자가 높다는 건 큰 물량이 조용히 오갔다는 뜻이지, 사자였는지 팔자였는지는 말해주지 않습니다.' },
        { h: '읽는 법', p: '40% 안팎은 평범합니다. 한 종목에서 그보다 «지속적으로» 높게 나오면 이례적인 기관 참여이고, 옵션 포지션과 함께 봐야 방향을 짐작할 수 있습니다. 하루 높은 건 아무 의미 없고, 며칠 이어지면서 콜월이 올라가면 다른 이야기입니다.' },
        { h: '정직한 한계', p: '장외 체결에는 믿을 만한 매수/매도 표시가 없습니다. «다크풀 매수 신호»를 파는 쪽은 그 정보가 «없는» 데이터에서 방향을 추정하는 겁니다. 우리는 비중을 보여주고, 포지션과 결합하는 판단은 사용자에게 맡깁니다.' },
      ],
      related: ['options-flow', 'max-pain'],
    },
    'max-pain': {
      slug: 'max-pain',
      title: '맥스페인 뜻과 계산법 — 숫자 예시로 쉽게',
      desc: '맥스페인(Max Pain) 뜻: 옵션 만기 때 매수자가 돌려받는 돈의 합이 가장 작아지는 행사가입니다. 행사가 3개짜리 예시로 계산해 보고, 주가가 그쪽으로 끌리는 이유와 의미가 없는 때를 설명합니다.',
      h1: '맥스페인, 제대로 읽기',
      lead: '맥스페인은 미결제 옵션의 총 가치가 가장 크게 소멸하는 가격입니다. 옵션 매수자 집단 전체에 가장 큰 «고통»을 주는 가격이라는 뜻입니다.',
      sections: [
        { h: '계산 방법', p: '모든 행사가마다, 주가가 정확히 그 값으로 마감했을 때 미결제 콜과 풋이 갖게 될 가치를 전부 더합니다. 그 합이 가장 작은 행사가가 맥스페인입니다. 미결제약정에 대한 산수일 뿐, 예측 모형이 아닙니다.' },
        { h: '숫자로 해 보는 예시', p: '행사가가 $90·$100·$110 세 개뿐이라고 해 봅시다. 남아 있는 콜은 차례로 100·200·300계약, 풋은 300·200·100계약입니다. 주가가 $90에 끝나면 콜은 받을 돈이 없고 풋이 모두 $400,000를 받습니다(1계약은 100주). $100에 끝나면 콜과 풋을 합쳐 $200,000, $110에 끝나면 다시 $400,000입니다. 합이 가장 작은 $100가 맥스페인입니다.' },
        { h: '가격이 끌리는 이유', p: '그 옵션을 판 마켓메이커는 계속 헤지합니다. 만기가 가까워져 시간가치가 무너질수록, 그 헤지가 미결제약정이 몰린 곳에서 멀어지는 움직임을 억제하는 방향으로 작동합니다. 실재하지만 약한 효과입니다 — 레일이 아니라 «중력»입니다.' },
        { h: '의미 있을 때와 없을 때', p: '월물 만기 직전 며칠, 유동성 있는 종목, 미결제약정이 한 곳에 몰렸을 때 가장 강합니다. 새 사이클이 막 열린 직후나, 딜러가 헤지하는 속도보다 뉴스가 주가를 다시 매기는 속도가 빠를 때는 거의 무의미합니다.' },
        { h: '우리 화면에서', p: '현재가 바로 옆에 맥스페인을 띄워 격차가 한눈에 보이게 했습니다. 만기 사이클 후반의 큰 격차가 눈여겨볼 구도이고, 사이클 첫날의 같은 격차는 보통 아닙니다.' },
      ],
      related: ['gamma-exposure', 'call-wall', 'open-interest', 'options-expiration-dates-2027'],
    },
    'gamma-exposure': {
      slug: 'gamma-exposure',
      title: '감마 노출(GEX)이란? 딜러 헤지가 시장을 흔드는 방식',
      desc: '감마 노출은 딜러 헤지가 가격 움직임을 증폭하거나 억제하는 정도입니다. 양의 감마와 음의 감마, 그리고 감마 플립 지점의 의미를 설명합니다.',
      h1: '감마 노출, 제대로 읽기',
      lead: '감마 노출은 기초자산이 움직일 때 딜러가 고객 반대편의 옵션 때문에 «얼마나 사고팔아야 하는지»를 나타냅니다.',
      sections: [
        { h: '양의 감마는 움직임을 억제한다', p: '딜러가 순매수 감마 상태면 헤지는 강세에 팔고 약세에 사는 방향입니다. 기계적으로 안정화 작용을 해서 실현 변동성을 눌러 조용한 박스권 장세를 만듭니다.' },
        { h: '음의 감마는 증폭한다', p: '딜러가 순매도 감마면 헤지가 반대로 돕니다 — 오르면 사고 내리면 팝니다. 같은 뉴스가 더 큰 움직임을 만듭니다. 헤지가 진행 방향으로 밀기 때문입니다.' },
        { h: '감마 플립', p: '딜러 순감마가 0을 지나는 가격이 플립 지점입니다. 위에서는 움직임이 눌리고 아래에서는 증폭됩니다. 지지·저항선이 아니라 «장의 성격이 바뀌는 경계»입니다.' },
        { h: '알려주지 못하는 것', p: '감마는 움직임이 «어떻게» 전개될지를 말하지, 움직임이 «올지»를 말하지 않습니다. 변동성 레짐 입력값이지 방향 신호가 아니며, 방향 신호처럼 파는 쪽은 과장하는 겁니다.' },
      ],
      related: ['gamma-squeeze', 'max-pain', 'options-flow'],
    },
    'gamma-squeeze': {
      slug: 'gamma-squeeze',
      title: '감마 스퀴즈 뜻 — 숏 스퀴즈와의 차이, 숫자 예시',
      desc: '감마 스퀴즈 뜻: 콜옵션을 판 쪽이 손실을 막으려고 주식을 사면서 주가가 더 빠르게 오르는 현상입니다. 숫자 예시로 계산해 보고, 숏 스퀴즈와의 차이와 끝나는 과정을 설명합니다.',
      h1: '감마 스퀴즈란 무엇인가요?',
      lead: '감마 스퀴즈는 상승이 상승을 부르는 급등입니다. 사람들이 콜옵션을 많이 사면, 그 콜을 판 회사는 손실을 막으려고 주식을 삽니다. 그 매수가 주가를 다시 밀어 올립니다.',
      sections: [
        { h: '숫자로 해 보는 예시', p: '마켓메이커(옵션을 사고팔아 주는 회사)가 콜 1,000계약을 팔았다고 해 봅시다. 주식으로는 10만 주에 해당합니다. 델타가 0.30이면 약 3만 주를 사서 손실에 대비합니다. 주가가 올라 델타가 0.50이 되면 5만 주가 필요하므로, 이미 오르는 주식을 2만 주 더 사야 합니다. 이 매수로 주가가 또 오르면 델타도 다시 올라 같은 일이 반복됩니다.' },
        { h: '숏 스퀴즈와 무엇이 다른가요?', p: '어쩔 수 없이 사는 쪽이 다릅니다. 숏 스퀴즈에서는 주가 하락에 건 공매도 투자자가 손실을 멈추려고 주식을 되삽니다. 감마 스퀴즈에서는 콜을 판 회사가 주가 전망과 상관없이 위험을 맞추려고 삽니다. 둘은 함께 일어날 수 있고, 주가만 보고는 어느 쪽인지 알 수 없습니다.' },
        { h: '일어나기 쉬운 조건', p: '만기가 가까운 콜에 매수가 몰리고, 그 행사가가 현재가 바로 위에 있으며, 주식 거래량이 적은 종목일 때입니다. 마켓메이커가 콜을 판 쪽이어야 한다는 조건도 있습니다. 반대로 투자자가 콜을 주로 팔았다면 마켓메이커의 헤지는 움직임을 오히려 늦춥니다.' },
        { h: '어떻게 끝나나요?', p: '연료는 새로운 콜 매수입니다. 매수가 멈추거나 콜이 만기를 맞으면 마켓메이커는 사 둔 주식이 필요 없어져 팔 수 있습니다. 같은 원리가 거꾸로 작동하므로 오를 때만큼 빠르게 떨어질 수 있습니다.' },
        { h: '2021년 게임스탑은 감마 스퀴즈였나요?', p: '가장 많이 드는 사례지만 의견이 갈립니다. 미국 증권거래위원회(SEC) 직원들은 2021년 10월 보고서에서 그해 1월 게임스탑에 감마 스퀴즈가 있었다는 증거를 찾지 못했다고 밝혔습니다. 마켓메이커가 전체로는 콜을 판 것이 아니라 사고 있었다는 점이 근거 가운데 하나입니다. 일부 연구자와 옵션 분석가는 이 해석에 동의하지 않습니다.' },
        { h: '무엇을 확인하면 되나요?', p: '순감마를 보면 마켓메이커의 헤지가 움직임을 늦출지 키울지 가늠할 수 있습니다. 콜월은 콜 포지션이 가장 많이 몰린 가격입니다. 둘 다 스퀴즈가 온다고 알려 주지는 않습니다. 마켓메이커의 실제 보유량은 밖에서 볼 수 없어 미결제약정으로 추정한 값입니다.' },
      ],
      related: ['gamma-exposure', 'call-wall', 'options-flow'],
    },
    'call-wall': {
      slug: 'call-wall',
      title: '콜월과 풋플로어 — 미결제약정 레벨 읽는 법',
      desc: '콜월과 풋플로어는 현재가 가까이에서 콜·풋 미결제약정이 가장 두꺼운 행사가입니다. 단기 저항·지지처럼 작동하는 이유와 무너지는 순간을 설명합니다.',
      h1: '콜월과 풋플로어, 제대로 읽기',
      lead: '콜월은 현재가보다 위(최대 20%)에서 콜 미결제약정이 가장 많은 행사가, 풋플로어는 그 하방 짝으로 현재가보다 아래(최대 20%)에서 풋 미결제약정이 가장 많은 행사가입니다. 중요한 이유는 «그 계약 반대편에 누가 있는가» 때문입니다.',
      sections: [
        { h: '콜월이 저항처럼 보이는 이유', p: '한 행사가에서 콜을 대량 매도한 딜러는 주식을 보유해 헤지합니다. 가격이 그 행사가에 다가갈 때쯤이면 헤지가 이미 대부분 채워져 있어, 추가 매수 압력이 델타 조정 물량과 만납니다. 그 행사가가 «부드러운 천장»처럼 작동합니다.' },
        { h: '풋플로어가 지지처럼 보이는 이유', p: '거울상입니다. 현재가 아래에 풋 미결제약정이 두꺼우면 딜러는 숏 헤지 상태이고, 가격이 그 행사가로 내려갈수록 헤지 조정이 «매수»가 되어 하락을 완충합니다.' },
        { h: '무너질 때', p: '이건 군중 포지션이지 법칙이 아닙니다. 실적, 금리 결정, 예상 못 한 공시 같은 진짜 촉매가 나오면 포지션이 버티는 속도보다 빠르게 주가가 다시 매겨지고 벽은 뚫립니다. 그 뒤엔 역할이 뒤바뀌는 경우가 많습니다.' },
        { h: '잘 쓰는 법', p: '예측이 아니라 «군중의 돈이 걸린 자리»로 읽으세요. 이미 벌어지고 있는 움직임의 틀을 잡는 데 가장 유용합니다 — 방금 콜월을 뚫었다는 사실은 «다음에 누가 조정해야 하는가»를 알려줍니다.' },
      ],
      related: ['max-pain', 'gamma-exposure', 'gamma-squeeze'],
    },
    'put-call-ratio': {
      slug: 'put-call-ratio',
      title: '풋콜 비율 — 무엇을 재고 어떻게 읽는가',
      desc: '풋콜 비율은 풋 활동을 콜 활동으로 나눈 값입니다. 거래량 기준과 미결제약정 기준의 차이, 그리고 임계값의 의미를 설명합니다.',
      h1: '풋콜 비율, 제대로 읽기',
      lead: '풋콜 비율은 풋 활동을 콜 활동으로 나눈 값입니다. 대략 0.7 아래면 강세 쪽, 1.0 위면 방어적으로 기울었다고 봅니다. 미묘한 부분은 «무엇을 나누느냐»에 있습니다.',
      sections: [
        { h: '거래량 기준 vs 미결제약정 기준', p: '거래량 비율은 오늘 체결된 계약을 씁니다 — 새로 생긴 의도의 스냅숏이고 빠르게 움직입니다. 미결제약정 비율은 아직 남아 있는 계약을 씁니다 — 누적된 상시 포지션이고 느리게 움직입니다. 둘은 어긋날 수 있고, 어긋나는 지점이 대개 흥미로운 부분입니다.' },
        { h: '임계값 읽기', p: '비율은 절대값이 아니라 그 종목 기준입니다. 옵션 군중이 구조적으로 헤지 중심인 종목은 일 년 내내 1.0 위에 있으면서도 아무 의미가 없습니다. 중요한 건 «그 종목 자신의 평소 대비 오늘» 입니다.' },
        { h: '극단값을 역발상으로 읽는 이유', p: '비율이 극단에 닿으면 포지션이 한쪽에 몰려 있다는 뜻입니다. 몰린 포지션은 취약한 포지션입니다 — 한계 매수자가 소진되어, 가장 많은 사람을 아프게 하는 움직임이 오히려 «쉬운» 쪽이 됩니다.' },
        { h: '플로우와 함께 보기', p: '비율은 균형을 알려주지 «누가 움직였는지»는 알려주지 않습니다. 큰 프리미엄이 실제로 어디서 찍혔는지와 함께 읽을 때 잡학에서 «맥락»으로 바뀝니다.' },
      ],
      related: ['options-flow', 'dark-pool', 'open-interest'],
    },
    'options-flow': {
      slug: 'options-flow',
      title: '옵션 플로우란? 이상 옵션 거래 읽는 법',
      desc: '옵션 플로우는 실제로 체결된 옵션 거래의 기록입니다. 무엇이 «이상»인지, 스윕이 왜 중요한지, 그리고 가장 흔한 오독을 설명합니다.',
      h1: '옵션 플로우, 제대로 읽기',
      lead: '옵션 플로우는 옵션 주문이 체결되는 흐름입니다. 잘 읽는다는 건 «일상적인 헤지»와 «진짜 확신이 실린 주문»을 갈라내는 일입니다.',
      sections: [
        { h: '무엇이 «이상»인가', p: '그 계약의 평소 활동 대비 크기, 지불한 프리미엄, 그리고 매도호가를 걷어갔는지 매수호가를 때렸는지입니다. 여러 거래소를 가로질러 «비싸게라도» 채운 대량 주문은, 가만히 걸어두고 결국 체결된 주문과 전혀 다른 진술입니다.' },
        { h: '스윕 vs 블록', p: '스윕은 즉시 채우려고 여러 거래소로 쪼갠 주문입니다 — 속도를 위해 나쁜 가격을 감수하고, 그 «다급함»이 곧 신호입니다. 블록은 협의해서 한 번에 찍는 거래로, 헤지나 스프레드의 일부인 경우가 많아 방향성 정보가 적습니다.' },
        { h: '가장 흔한 오독', p: '큰 콜 매수가 자동으로 강세는 «아닙니다». 스프레드의 한 다리일 수도, 주식 숏에 대한 헤지일 수도, 커버드콜 롤링일 수도 있습니다. 큰 콜 체결을 전부 상승 베팅으로 읽는 것이 플로우 해석에서 가장 흔한 실수입니다.' },
        { h: '우리가 보여주는 것', p: '플로우를 상시 포지션(미결제약정·맥스페인·벽)과 «나란히» 보여줍니다. 한 건의 체결만으로는 알 수 없는 것이, 변하고 있는 포지션과 대조하면 보이기 때문입니다.' },
      ],
      related: ['dark-pool', 'put-call-ratio', 'open-interest'],
    },
    'open-interest': {
      slug: 'open-interest',
      title: '미결제약정 — 신규 진입과 청산을 구분하는 법',
      desc: '미결제약정은 아직 남아 있는 옵션 계약 수입니다. 이 값이 «늘었다»는 것은 계약이 새로 만들어졌다는 뜻입니다. 그 구분 하나가 기관의 신규 베팅과 단순 청산을 갈라놓습니다.',
      h1: '미결제약정, 제대로 읽기',
      lead: '거래량은 오늘 손바뀜한 계약 수이고, 미결제약정은 장이 끝난 뒤에도 남아 있는 계약 수입니다. 거래량이 크다고 새 포지션은 아닙니다 — 누군가 정리했을 수도 있습니다. 포지션이 «생겼는지»는 미결제약정만 말해 줍니다.',
      sections: [
        { h: '미결제약정은 언제 늘어나나', p: '신규로 사는 쪽과 신규로 파는 쪽이 만나야 계약이 «생깁니다». 어느 한쪽이라도 청산이면 미결제약정은 늘지 않습니다. 그래서 거래량은 폭발했는데 미결제약정이 제자리인 행사가는 기존 보유자끼리의 손바뀜이지 매집이 아닙니다 — 그런데 시장에서는 흔히 반대로 소개됩니다.' },
        { h: '우리는 «잔고»가 아니라 «증감»을 읽습니다', p: '잔고는 누적된 과거이고 군중이 이미 어디 서 있는지를 말합니다. 증감은 «오늘 무슨 일이 있었나»입니다. 우리 화면은 행사가별 일일 증감을 명목가로 환산해 보여 줍니다. 그래야 $600짜리 종목의 1,198계약과 $224짜리의 27,189계약을 같은 잣대로 비교할 수 있습니다.' },
        { h: '가격과 같이 볼 때', p: '가격이 오르면서 미결제약정이 늘면 새 매수 노출이 쌓이는 것입니다. 가격이 내리면서 늘면 새 매도 또는 헤지 노출입니다. 방향과 무관하게 «줄어들면» 포지션이 정리되는 중이고, 청산이 만드는 움직임은 새 자금이 만드는 움직임보다 대체로 오래가지 않습니다.' },
        { h: '하루 시차는 실재합니다', p: '미결제약정은 장 마감 정산 이후에 공표됩니다. 따라서 보이는 증감은 «앞선 세션»에 쌓인 것입니다. 장중 실시간 미결제약정을 보여 준다는 곳은 추정치를 보여 주는 것입니다. 우리는 그 숫자가 «어느 세션의 것인지»를 표시하고, 실시간인 척하지 않습니다.' },
      ],
      related: ['options-flow', 'put-call-ratio', 'max-pain'],
    },
    'market-selloff': {
      slug: 'market-selloff',
      title: '미국 주식 급락한 날 무엇을 봐야 하나: VIX·반도체지수·실적 예상 변동폭',
      desc: '미국 주식 급락 때 VIX와 반도체지수, 옵션 가격에 반영된 실적 예상 변동폭을 읽는 법을 살펴봅니다.',
      h1: '미국 주식 급락한 날 무엇을 봐야 하나: VIX·반도체지수·실적 예상 변동폭',
      lead: '미국 주식이 폭넓게 하락하면 개별 종목의 움직임을 맥락에 놓기 어렵습니다. 변동성, 반도체 종목, 실적 예상치는 같은 장을 서로 다른 각도에서 보여주지만 다음 방향을 예측하지는 않습니다.',
      sections: [
        { h: 'VIX와 변동성 곡선', p: 'VIX는 S&P 500 옵션 가격에서 산출한 단기 예상 변동성이고 VIX3M은 더 긴 기간의 예상 변동성입니다. VIX가 VIX3M보다 높은 역전은 옵션 가격에 반영된 단기 변동성이 장기보다 크다는 뜻입니다. 어느 쪽도 시장 방향을 알려주지는 않습니다.' },
        { h: '반도체지수가 더 크게 움직일 수 있는 이유', p: '필라델피아 반도체지수(SOX)는 반도체 제조사와 장비 기업에 집중되어 있고 나스닥은 더 다양한 업종을 포함합니다. 공통된 업황과 집중된 구성 때문에 SOX가 나스닥보다 크게 움직일 수 있지만 매번 그런 것은 아닙니다.' },
        { h: '실적 예상과 실제 반응', p: '급락 주간에는 회사 실적뿐 아니라 시장 전반의 불확실성이 옵션 가격을 높여 발표 전 예상 변동폭이 커질 수 있지만, 항상 커지는 것은 아닙니다. SIGNUM HQ에서 발표 전 예상 변동폭을 확인하고 발표 뒤에는 제공되는 실적 예상 대 실제 비교나 급락 브리핑에서 종가 대비 실제 반응을 비교합니다. 옵션 예상 범위는 만기까지, 실제 반응은 정규장 한 세션의 종가 대비 변화를 다루므로 기간이 다릅니다. 예상 범위는 보장선이 아닙니다.' },
        { h: '사례', p: '2026-11-05에 S&P는 4.36%, 나스닥은 5.52%, SOX는 12.25% 하락했고 VIX는 28.18로 마감했습니다. 반도체 주도 하락이었습니다. 이 관측만으로 원인이나 다음 움직임을 단정할 수 없습니다.' },
      ],
      related: ['earnings-expected-move', 'options-flow'],
    },
    'earnings-expected-move': {
      slug: 'earnings-expected-move',
      title: '실적 발표 전 예상 변동폭: 미국 주식이 발표 뒤 얼마나 움직일지 미리 보는 법',
      desc: '미국 주식의 실적 발표 전 예상 변동폭을 계산하고, 옵션 만기와 하루 주가 반응의 차이를 읽는 법을 알아봅니다.',
      h1: '실적 발표 전 예상 변동폭: 미국 주식이 발표 뒤 얼마나 움직일지 미리 보는 법',
      lead: '미국 주식은 실적 발표 뒤 크게 움직일 수 있습니다. 예상 변동폭은 발표 전 옵션 가격에 반영된 움직임의 크기를 보여주며, 주가가 오를지 내릴지는 알려주지 않습니다.',
      sections: [
        { h: '계산 방법', p: '같은 행사가와 만기의 등가격(ATM) 콜과 풋 가격을 더한 ATM 스트래들 가격을 주가로 나눕니다. 결과는 양쪽 방향의 대략적인 퍼센트 범위이며, 예측이나 보장된 경계가 아닙니다.' },
        { h: '기간을 구분해 읽기', p: '옵션 가격은 만기까지의 움직임을 반영하지만, 여기서 실제 반응은 정규장 종가에서 다음 종가까지 하루입니다. 두 기간은 다릅니다. 실적 발표 후 불확실성이 줄면서 내재변동성(IV)이 하락하는 경우가 많아 주가가 움직여도 옵션 가격은 떨어질 수 있습니다.' },
        { h: '실제 사례 두 가지', p: '블록(XYZ)은 2026년 11월 3일 장 마감 후 발표 전 예상 ±8.8%에 비해 11월 3일 종가부터 4일 종가까지 +15.3%로 범위 밖이었습니다. 데이터독(DDOG)은 11월 4일 장 시작 전 발표에 대해 예상 ±14.5%, 같은 종가 간 반응 −14.4%로 범위 안이었습니다. 두 예상치는 모두 11월 3일 세션과 11월 6일 만기 기준입니다.' },
        { h: '시즌 누적과 한계', p: '2026년 10월 13일~11월 4일 발표 중 저장된 완전한 29종목의 하루 반응은 22종목이 예상 범위 안이었습니다. 누락된 기록은 제외되므로 전체 실적 발표 종목의 결과도, 미래 결과의 보장도 아닙니다. 정보 제공·교육 목적이며 투자 자문이나 매수·매도 추천이 아닙니다.' },
      ],
      related: ['options-flow', 'open-interest'],
    },
  },

  ja: {
    'big-tech-earnings-dates': {
      slug: 'big-tech-earnings-dates',
      title: 'GAFAM・テスラの決算日 2027年1月〜2月（日本時間）',
      desc: 'アップル、マイクロソフト、アルファベット、アマゾン、メタ、エヌビディア、テスラ、ネットフリックスの次の決算日を日本時間で一覧。確定と予定を分け、オプションの予想変動幅も掲載しています。',
      h1: '2027年1月〜2月 GAFAM・テスラの決算日',
      lead: 'アップル、マイクロソフト、アルファベット、アマゾン、メタ、エヌビディア、テスラ、ネットフリックスの決算日を日本時間でまとめました。企業が発表した日付と、まだ予定の日付を分けて表示しています。',
      sections: [
        { h: '確定と予定の違いは？', p: '企業が自ら日付を発表した場合だけ「確定」と表示します。それまでは決算カレンダーの日付を「予定」として載せ、発表を確認したら「確定」に切り替えます。日付は変更されることもあるので、企業のIRページも合わせて確認してください。' },
        { h: '日本時間ではいつ出る？', p: '米国の引け後に発表される決算は、日本時間では翌日の朝に出ます。そのため表の日付は米国の日付より1日後になります。今回の日程をまだ発表していない企業は、前回と同じ時間帯と仮定して計算しています。前回の時間帯も分からない場合は、米国の日付をそのまま載せています。' },
        { h: 'オプションはどれくらいの値動きを見込んでいる？', p: '予想変動幅は、決算の前後に株価が上下どちらかへどれだけ動くかをオプション価格から読み取った大きさです。方向は示しません。その下に、前回の決算での予想と実際の終値変動を載せています。企業名を押すと詳しく見られます。' },
        { h: 'なぜ市場全体が動くのか', p: 'S&P500とナスダック100に占める割合が大きいため、1社が大きく動くと指数も揺れます。AI投資の計画は、半導体や関連部品の企業の株価にも影響します。' },
      ],
      related: ['bank-earnings-dates', 'fomc-cpi-jobs-dates-2027', 'earnings-expected-move'],
    },
    'options-expiration-dates-2027': {
      slug: 'options-expiration-dates-2027',
      title: '2027年 米国オプション満期日・メジャーSQの日程',
      desc: '2027年の米国株オプション（月次）の満期日12回と、メジャーSQにあたる4回を日本時間とともに掲載。NYSEのカレンダーに基づき、6月は17日（木）です。',
      h1: '2027年の米国オプション満期日',
      lead: '米国株の月次オプションは毎月第3金曜日に満期を迎えます。2027年の最初の満期日は1月15日です。6月だけは第3金曜日の18日が休場のため、1日早い17日（木）になります。',
      sections: [
        { h: '米国のメジャーSQはいつ？', p: '株価指数先物、株価指数オプション、個別株オプションの満期が重なる日で、米国ではトリプルウィッチングと呼ばれます。2027年は3月19日、6月17日、9月17日、12月17日です。売買高が普段より大きく増え、特に引け前の1時間に集中します。' },
        { h: '日本時間では何時まで？', p: '満期を迎える株式オプションは、その日の米国市場が閉まるまで取引されます。日本時間では翌日の午前6時、夏時間は午前5時です。1セントでも利益が出る状態で終わった契約は通常自動で権利行使されるため、株式で受け取りたくない場合は先に決済しておく必要があります。' },
        { h: 'ウィークリーオプションは？', p: '大型株やETFの多くには毎週金曜日に満期を迎えるオプションもあり、ほかの曜日に満期があるものもあります。表には、建玉が最も積み上がりやすい月次の満期日だけを載せています。' },
        { h: '満期日が株価に影響する理由', p: 'オプションを売ったマーケットメイカーは株式でリスクを抑えており、満期が近づくほどその量をこまめに調整します。オプションの買い手の損失が最も大きくなる価格、マックスペインを参考にする投資家もいます。ただし目安の一つで、終値を予測するものではありません。' },
      ],
      related: ['max-pain', 'open-interest', 'fomc-cpi-jobs-dates-2027'],
    },
    'fomc-cpi-jobs-dates-2027': {
      slug: 'fomc-cpi-jobs-dates-2027',
      title: '2027年 FOMC日程・米国CPI・雇用統計の発表日（日本時間）',
      desc: '2027年に開かれる8回のFOMC（金利決定は7回）と、米国の消費者物価指数（CPI）・雇用統計の発表日を日本時間でまとめました。FRBと米労働統計局の公式日程に基づいています。',
      h1: '2027年のFOMC・CPI・雇用統計の日程',
      lead: '2027年最初の金利発表は、日本時間1月28日（木）の午前4時です。その前に、12月分の雇用統計が1月8日（金）、12月分のCPIが1月13日（水）の22:30に発表されます。いずれもFRBと米労働統計局の公式日程です。',
      sections: [
        { h: '日本時間では何時？', p: '金利は通常、会合2日目の米東部時間14時に発表されます。日本時間では翌日の午前4時、米国の夏時間（2027年3月14日〜11月6日）は午前3時です。CPIと雇用統計は22:30、夏時間は21:30に発表されます。' },
        { h: '2027年の金利決定は何回？', p: '7回です。会合は8回ありますが、10月26〜27日は戦略を話し合う場で、金利は決めません。FRBは2026年11月12日に日程を変更し、年内最後の会合も12月7〜8日から11月16〜17日に移しました。古いカレンダーには変更前の日付が残っていることがあります。' },
        { h: 'ドットチャートが出る会合は？', p: '3月、6月、9月、11月です。この4回は、FRB高官が今後の金利をどう見ているかを示すドットチャートと経済見通しも公表されます。' },
        { h: 'この日に株価が大きく動く理由', p: '金利が変わると、投資家が企業の将来の利益に払う値段も変わります。物価や雇用が予想と違うと、数分で市場全体が動くことがあります。成長株や小型株は特に大きく動きがちです。' },
        { h: '日程は変わる？', p: '変わることがあります。FRBは直前の会合で確定するまで各会合を暫定日程としており、米労働統計局も発表日を変更する場合があります。どちらの日程も2026年12月26日に確認しました。' },
      ],
      related: ['bank-earnings-dates', 'big-tech-earnings-dates', 'options-expiration-dates-2027'],
    },
    'bank-earnings-dates': {
      slug: 'bank-earnings-dates',
      title: '米国銀行株の決算日 2027年1月（10〜12月期）',
      desc: 'JPモルガン、シティ、ウェルズ・ファーゴ、モルガン・スタンレー、バンク・オブ・アメリカ、ゴールドマンの決算日と日本時間、オプションの予想変動幅。企業が発表した日程だけを掲載しています。',
      h1: '2027年1月の米国銀行株の決算日',
      lead: 'JPモルガン・チェース、シティグループ、ウェルズ・ファーゴ、モルガン・スタンレーは1月14日（木）にそろって決算を発表します。バンク・オブ・アメリカは15日（金）、ゴールドマン・サックスは19日（火）です。表には企業が自ら発表した日程だけを載せています。',
      sections: [
        { h: '銀行が最初に発表する理由', p: '大手銀行は決算の締めが早く、決算シーズンの先頭に立ちます。年末の消費や企業の資金繰りを最初に示す数字なので、ほかの金融株も一緒に動くことがよくあります。' },
        { h: '日本時間では何時に出る？', p: '大手銀行は米国の通常取引が始まる前に発表します。1月の取引開始は日本時間23:30なので、その日の夜に数字が出て、最初の反応はプレマーケットに表れます。' },
        { h: 'オプションはどれくらいの値動きを見込んでいる？', p: 'オプション価格には、発表後に株価が上下どちらかへどれだけ動くかという予想が含まれます。表には、気配がある場合の銀行別の予想変動幅と前回の発表結果を並べました。銀行を押すと、それ以前の発表も確認できます。' },
        { h: '表にない銀行は', p: '企業がまだ日程を発表していないか、当社で確認できていない銀行です。1月18日（月）はキング牧師記念日で米国市場は休場です。決算日は変わることがあるので、売買の前に企業のIRページでも確認してください。' },
      ],
      related: ['big-tech-earnings-dates', 'earnings-expected-move', 'google-sheets-earnings-date'],
    },
    'google-sheets-earnings-date': {
      slug: 'google-sheets-earnings-date',
      title: 'スプレッドシートで米国株の決算日を開く数式',
      desc: 'GOOGLEFINANCEには決算日の項目がありません。数式を1つ貼るだけで、シートの銘柄ごとに次の決算日のページを開けます。拡張機能もスクリプトも不要です。',
      h1: 'Googleスプレッドシートから米国株の決算日を開く',
      lead: 'GOOGLEFINANCE関数は株価やPER、EPSを取得できますが、次の決算日の項目はありません。この数式を貼ると銘柄の横にリンクができ、押すとその銘柄の決算日が開きます。',
      sections: [
        { h: 'シートの準備', p: 'A1に銘柄、B1に決算日、C1に動いた理由と入力します。A2から下に銘柄コードを入れます。例：NVDA、MU、JPM。小文字でも開きます。' },
        { h: '決算日の数式', p: 'B2に貼り、銘柄がある行まで下にコピーします。銘柄がない行は空欄のままです。', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/ja/earnings/"&UPPER(TRIM(A2)),"決算日を見る"))' },
        { h: '動いた理由の数式', p: 'C2に貼り、下にコピーします。最近の値動きを説明する報道と出典が表示されます。確認できる報道がない場合は、その旨を表示します。', code: '=IF(TRIM(A2)="","",HYPERLINK("https://www.signumhq.com/ja/why/"&UPPER(TRIM(A2)),"理由を見る"))' },
        { h: 'この数式でできないこと', p: 'ページを開くためのリンクです。日付や株価をセルに取り込むことはできません。SPYなどのETFには決算ページがなく、一部の小型株は未対応です。決算日は変わることがあるので、売買の前に企業のIRページでも確認してください。' },
      ],
      related: ['earnings-expected-move', 'market-selloff'],
    },
    'dark-pool': {
      slug: 'dark-pool',
      title: 'ダークプール比率とは？取引所外取引の読み方',
      desc: 'ダークプール比率は、公開取引所の外で成立した取引の割合です。この数字が何を意味し、どこからが高いのか、個別銘柄でどう読むかを解説します。',
      h1: 'ダークプール比率の読み方',
      lead: 'ダークプールは、機関投資家が注文を公開板に出さずに取引する私設の執行場所です。約定自体は事後にテープへ報告されますが、注文が埋まる間は意図が見えません。',
      sections: [
        { h: '機関が使う理由', p: '年金基金が200万株を公開市場で買えば、注文が終わる前に価格が自分に不利に動きます。ダークプール経由なら現在値に近い水準で埋められます。合法かつ規制下にあり、平常時でも米国株の出来高の約40%が取引所外で成立します。' },
        { h: 'この％が実際に測るもの', p: 'ダークプール比率は、その銘柄・そのセッションにおける「取引所外出来高 ÷ 総出来高」です。比率であって方向ではありません — 数字が高いのは大口が静かに動いたという意味で、買いか売りかは示しません。' },
        { h: '読み方', p: '40%前後は普通です。一銘柄でそれを大きく超える状態が「続く」なら異例の機関参加で、方向を推し量るにはオプションのポジションと合わせて見る必要があります。一日高いだけでは何も言えず、数日続きながらコールウォールが切り上がるなら別の話です。' },
        { h: '正直な限界', p: '取引所外の約定には信頼できる売買フラグがありません。「ダークプール買いシグナル」を売る側は、その情報が「入っていない」データから方向を推定しています。当社は比率を示し、ポジションと組み合わせる判断は利用者に委ねます。' },
      ],
      related: ['options-flow', 'max-pain'],
    },
    'max-pain': {
      slug: 'max-pain',
      title: 'マックスペインとは？意味と計算方法を数字の例で解説',
      desc: 'マックスペインとは、オプション満期時に買い手が受け取る金額の合計が最も小さくなる権利行使価格です。3つの行使価格の例で計算し、株価が引き寄せられる理由と意味を失う場面を解説します。',
      h1: 'マックスペインの読み方',
      lead: 'マックスペインは、建玉の総価値が最も大きく消滅する価格です。オプション買い手全体に最大の「痛み」を与える価格、という意味です。',
      sections: [
        { h: '計算方法', p: '各権利行使価格について、株価がちょうどそこで引けた場合に建玉のコールとプットが持つ価値をすべて合計します。その合計が最小になる価格がマックスペインです。建玉に対する算術であり、予測モデルではありません。' },
        { h: '数字で見る計算例', p: '行使価格が$90・$100・$110の3つだけだとします。残っているコールは順に100・200・300枚、プットは300・200・100枚です。株価が$90で終わればコールはゼロ、プットの受取額は合計$400,000です（1枚は100株）。$100で終わればコールとプットの合計は$200,000、$110で終われば再び$400,000。合計が最も小さい$100がマックスペインです。' },
        { h: '価格が引き寄せられる理由', p: 'そのオプションを売ったマーケットメイカーは継続的にヘッジします。満期が近づき時間価値が崩れるほど、そのヘッジが建玉の厚い水準から離れる動きを抑える方向に働きます。実在するが弱い効果です — レールではなく「重力」です。' },
        { h: '効く場面と効かない場面', p: '月限の満期直前の数日、流動性のある銘柄、建玉が一点に集中しているときに最も強く働きます。新しいサイクルが始まった直後や、ディーラーのヘッジより速くニュースが株価を値洗いしているときはほぼ無意味です。' },
        { h: '当社の表示', p: '現在値のすぐ横にマックスペインを置き、乖離が一目で分かるようにしています。満期サイクル後半の大きな乖離が注目すべき構図で、サイクル初日の同じ乖離は通常そうではありません。' },
      ],
      related: ['gamma-exposure', 'call-wall', 'open-interest', 'options-expiration-dates-2027'],
    },
    'gamma-exposure': {
      slug: 'gamma-exposure',
      title: 'ガンマエクスポージャー(GEX)とは？ディーラーヘッジの仕組み',
      desc: 'ガンマエクスポージャーは、ディーラーのヘッジが値動きを増幅するか抑制するかを表します。正負のガンマと、ガンマフリップの意味を解説します。',
      h1: 'ガンマエクスポージャーの読み方',
      lead: 'ガンマエクスポージャーは、原資産が動いたときにディーラーが顧客の反対side のオプションのためにどれだけ売買しなければならないかを示します。',
      sections: [
        { h: '正のガンマは動きを抑える', p: 'ディーラーがネットでガンマ買いの状態だと、ヘッジは強いところで売り、弱いところで買う方向になります。機械的に安定化に働き、実現ボラティリティを圧縮して静かなレンジ相場を生みます。' },
        { h: '負のガンマは増幅する', p: 'ディーラーがネットでガンマ売りだと、ヘッジは逆に回ります — 上がれば買い、下がれば売る。同じニュースがより大きな動きを生みます。ヘッジが進行方向へ押すからです。' },
        { h: 'ガンマフリップ', p: 'ディーラーのネットガンマがゼロを跨ぐ価格がフリップ地点です。その上では動きが抑えられ、下では増幅されます。支持線・抵抗線ではなく「相場の性格が変わる境目」です。' },
        { h: '示せないこと', p: 'ガンマは動きが「どう」展開するかを語り、動きが「来るか」は語りません。ボラティリティ・レジームの入力値であって方向シグナルではなく、方向シグナルとして売る側は誇張しています。' },
      ],
      related: ['gamma-squeeze', 'max-pain', 'options-flow'],
    },
    'gamma-squeeze': {
      slug: 'gamma-squeeze',
      title: 'ガンマスクイーズとは？ショートスクイーズとの違いを数字の例で解説',
      desc: 'ガンマスクイーズとは、コールを売った側が損失を防ぐために株を買い、株価がさらに速く上がる現象です。数字の例、ショートスクイーズとの違い、終わり方をわかりやすく説明します。',
      h1: 'ガンマスクイーズとは？',
      lead: 'ガンマスクイーズは、上昇がさらに上昇を呼ぶ急騰です。コールオプションがたくさん買われると、そのコールを売った会社は損失を防ぐために株を買います。その買いが株価をもう一段押し上げます。',
      sections: [
        { h: '数字で見る例', p: 'マーケットメーカー（オプションの売買に応じる会社）がコールを1,000枚売ったとします。株数にすると10万株分です。デルタが0.30なら、約3万株を買って損失に備えます。株価が上がってデルタが0.50になると5万株が必要になり、すでに上がっている株をさらに2万株買わなければなりません。この買いで株価がまた上がるとデルタも上がり、同じことが繰り返されます。' },
        { h: 'ショートスクイーズとの違い', p: '買わざるを得ない人が違います。ショートスクイーズでは、値下がりに賭けた空売り投資家が損失を止めるために株を買い戻します。ガンマスクイーズでは、コールを売った会社が株価の見通しに関係なく、リスクを調整するために買います。両方が同時に起きることもあり、株価だけではどちらか判断できません。' },
        { h: '起きやすい条件', p: '満期が近いコールに買いが集中し、権利行使価格が現在値のすぐ上にあり、株の売買が少ない銘柄のときです。マーケットメーカーがコールの売り手であることも条件です。逆に投資家が主にコールを売っている場合、マーケットメーカーのヘッジは値動きを抑える方向に働きます。' },
        { h: 'どう終わるのか', p: '燃料は新しいコールの買いです。買いが止まるかコールが満期を迎えると、マーケットメーカーは買っておいた株が不要になり、売ることができます。同じ仕組みが逆に働くため、上昇と同じくらい速く下がることがあります。' },
        { h: '2021年のゲームストップはガンマスクイーズだったのか', p: '最もよく挙げられる例ですが、見方は分かれています。米証券取引委員会（SEC）のスタッフは2021年10月の報告書で、同年1月のゲームストップにガンマスクイーズの証拠は見つからなかったとしました。マーケットメーカーが全体としてコールを売るのではなく買っていたことが理由の一つです。一部の研究者やオプション分析者はこの解釈に反対しています。' },
        { h: '何を確認すればよいか', p: 'ネットガンマを見ると、マーケットメーカーのヘッジが値動きを抑えるのか大きくするのかの目安になります。コールウォールはコールの建玉が最も集まる価格です。どちらもスクイーズが来ることを知らせるものではありません。マーケットメーカーの実際の保有は外から見えないため、建玉から推定した値です。' },
      ],
      related: ['gamma-exposure', 'call-wall', 'options-flow'],
    },
    'call-wall': {
      slug: 'call-wall',
      title: 'コールウォールとプットフロア — 建玉水準の読み方',
      desc: 'コールウォールとプットフロアは、現在値の近くでコール・プットの建玉が最も厚い権利行使価格です。短期の抵抗・支持として働く理由と、崩れる場面を解説します。',
      h1: 'コールウォールとプットフロアの読み方',
      lead: 'コールウォールは現在値より上(最大20%)でコール建玉が最も多い権利行使価格、プットフロアはその下方の対で、現在値より下(最大20%)でプット建玉が最も多い権利行使価格です。重要なのは「その契約の反対側に誰がいるか」だからです。',
      sections: [
        { h: 'ウォールが抵抗のように働く理由', p: 'ある権利行使価格でコールを大量に売ったディーラーは、株式を保有してヘッジします。価格がその水準に近づく頃にはヘッジがほぼ埋まっており、追加の買い圧力がデルタ調整の供給とぶつかります。その価格が「柔らかい天井」のように働きます。' },
        { h: 'フロアが支持のように働く理由', p: '鏡像です。現在値の下にプット建玉が厚いとディーラーはショートヘッジの状態で、価格がその水準へ下がるほどヘッジ調整が「買い」となり下落を和らげます。' },
        { h: '崩れるとき', p: 'これは群衆のポジションであって法則ではありません。決算、金利決定、想定外の開示といった本物の触媒が出れば、ポジションが支える速度より速く株価が値洗いされ、ウォールは破られます。その後は役割が入れ替わることが多いです。' },
        { h: '上手な使い方', p: '予測ではなく「群衆の資金が置かれている場所」として読んでください。すでに起きている動きの枠組みを掴むのに最も有用です — いまコールウォールを抜けたという事実は「次に誰が調整しなければならないか」を教えてくれます。' },
      ],
      related: ['max-pain', 'gamma-exposure', 'gamma-squeeze'],
    },
    'put-call-ratio': {
      slug: 'put-call-ratio',
      title: 'プットコールレシオ — 何を測り、どう読むか',
      desc: 'プットコールレシオはプットの活動をコールの活動で割った値です。出来高ベースと建玉ベースの違い、しきい値の意味を解説します。',
      h1: 'プットコールレシオの読み方',
      lead: 'プットコールレシオはプットの活動をコールの活動で割った値です。概ね0.7未満なら強気寄り、1.0超なら防御寄り。妙味は「何を割っているか」にあります。',
      sections: [
        { h: '出来高ベース vs 建玉ベース', p: '出来高レシオは今日成立した契約を使います — 新しい意図のスナップショットで速く動きます。建玉レシオは残っている契約を使います — 積み上がった常設ポジションで遅く動きます。両者は食い違うことがあり、その食い違いこそ面白い部分です。' },
        { h: 'しきい値の読み方', p: 'レシオは絶対値ではなく銘柄基準です。オプションの群衆が構造的にヘッジ中心の銘柄は、一年中1.0超にいながら何の意味も持ちません。重要なのは「その銘柄自身の平常時に対する今日」です。' },
        { h: '極端値を逆張りで読む理由', p: 'レシオが極端に振れると、ポジションが片側に偏っているということです。偏ったポジションは脆いポジションです — 限界的な買い手が尽き、最も多くの人が痛む動きの方が「起きやすく」なります。' },
        { h: 'フローと合わせて見る', p: 'レシオはバランスを教えますが「誰が動いたか」は教えません。大きなプレミアムが実際にどこで約定したかと併せて読むことで、雑学から「文脈」に変わります。' },
      ],
      related: ['options-flow', 'dark-pool', 'open-interest'],
    },
    'options-flow': {
      slug: 'options-flow',
      title: 'オプションフローとは？異常オプション取引の読み方',
      desc: 'オプションフローは実際に成立したオプション取引の記録です。何が「異常」なのか、スイープがなぜ重要か、最もよくある誤読を解説します。',
      h1: 'オプションフローの読み方',
      lead: 'オプションフローはオプション注文が約定していく流れです。上手に読むとは「日常的なヘッジ」と「本物の確信が乗った注文」を切り分けることです。',
      sections: [
        { h: '何が「異常」か', p: 'その契約の通常の活動に対する大きさ、支払ったプレミアム、そして売り気配を取りに行ったか買い気配を叩いたか。複数の取引所をまたいで「高くても」埋めた大口注文は、置いておいて結局約定した注文とはまったく別の意思表示です。' },
        { h: 'スイープ vs ブロック', p: 'スイープは即時に埋めるため複数venue に分割した注文で、速度のために悪い価格を受け入れます — その「切迫感」こそがシグナルです。ブロックは相対で一度に printされ、ヘッジやスプレッドの一部であることが多く方向情報は乏しくなります。' },
        { h: '最もよくある誤読', p: '大きなコール買いが自動的に強気とは「限りません」。スプレッドの一本かもしれず、株式ショートに対するヘッジかもしれず、カバードコールのロールかもしれません。大口のコール約定をすべて上昇への賭けと読むのが、フロー解釈で最も多い誤りです。' },
        { h: '当社が示すもの', p: 'フローを常設ポジション(建玉・マックスペイン・ウォール)と「並べて」表示します。一件の約定だけでは分からないことが、変化しつつあるポジションと対照すると見えてくるからです。' },
      ],
      related: ['dark-pool', 'put-call-ratio', 'open-interest'],
    },
    'open-interest': {
      slug: 'open-interest',
      title: '建玉（未決済約定）— 新規建てと手仕舞いを見分ける',
      desc: '建玉は残っているオプション契約数です。増えたということは契約が新しく作られたということ。この一点が、機関の新規ポジションと単なる手仕舞いを分けます。',
      h1: '建玉の読み方',
      lead: '出来高は今日手が変わった契約数、建玉は取引終了後も残っている契約数です。出来高が大きくても新規とは限りません — 誰かが手仕舞っただけかもしれない。ポジションが「存在するようになったか」は建玉だけが答えます。',
      sections: [
        { h: '建玉はいつ増えるのか', p: '新規で買う側と新規で売る側が出会って初めて契約が「生まれ」ます。どちらか一方でも手仕舞いなら建玉は増えません。つまり出来高が爆発しているのに建玉が横ばいの権利行使価格は、既存保有者どうしの回転であって蓄積ではありません — 市場ではしばしば逆に語られます。' },
        { h: '残高ではなく「増減」を読む', p: '残高は積み上がった過去であり、群衆がすでにどこにいるかを示します。増減は「今日何が起きたか」です。当社の画面は権利行使価格ごとの日次増減を想定元本に換算して示します。そうしないと $600 銘柄の 1,198 枚と $224 銘柄の 27,189 枚を同じ物差しで比べられません。' },
        { h: '価格と併せて読む', p: '価格上昇とともに建玉が増えるなら新規の買い持ちが積まれています。価格下落とともに増えるなら新規の売り持ちかヘッジです。方向を問わず減っているなら手仕舞いが進んでおり、手仕舞いが生む動きは新規資金が生む動きより持続しにくい傾向があります。' },
        { h: '一日のずれは実在する', p: '建玉は取引終了後の清算を経て公表されます。したがって見えている増減は「以前のセッション」で積まれたものです。ザラ場中のリアルタイム建玉を示すものは推定値です。当社はその数値が「どのセッションのものか」を明示し、リアルタイムであるかのようには見せません。' },
      ],
      related: ['options-flow', 'put-call-ratio', 'max-pain'],
    },
    'market-selloff': {
      slug: 'market-selloff',
      title: '米国株が急落した日に見るべきもの：VIX・半導体指数・決算の想定変動幅',
      desc: '米国株の急落時に、VIX、半導体指数、オプション価格に織り込まれた決算の想定変動幅を読み解きます。',
      h1: '米国株が急落した日に見るべきもの：VIX・半導体指数・決算の想定変動幅',
      lead: '米国株が幅広く下落すると、個別銘柄の動きを文脈に置くのは難しくなります。変動性、半導体銘柄、決算の想定値は同じ相場を異なる角度から示しますが、次の方向を予測するものではありません。',
      sections: [
        { h: 'VIXと変動性の曲線', p: 'VIXはS&P 500のオプション価格から算出する短期の予想変動率で、VIX3Mはより長い期間の予想変動率です。VIXがVIX3Mを上回る逆転は、オプション価格に織り込まれた短期の変動率が長期を上回ることを意味します。どちらも相場の方向を示すものではありません。' },
        { h: '半導体指数が大きく動きうる理由', p: 'フィラデルフィア半導体指数（SOX）は半導体メーカーと製造装置企業に集中し、ナスダックはより幅広い業種を含みます。共通する業界需要や構成の集中によってSOXがナスダックより大きく動くことがありますが、毎回そうなるわけではありません。' },
        { h: '決算の想定と実際の反応', p: '急落週には企業決算だけでなく市場全体の不確実性もオプション価格を押し上げ、発表前の想定変動幅が広がることがありますが、常に広がるわけではありません。SIGNUM HQで発表前の想定変動幅を確認し、発表後は提供される決算の想定と実際の比較や急落ブリーフィングで終値ベースの実際の反応と比べます。オプションの想定範囲は満期まで、実際の反応は通常取引の一セッションの終値間の変化なので、期間が異なります。想定範囲は保証ではありません。' },
        { h: '事例', p: '2026-11-05はS&Pが4.36%、ナスダックが5.52%、SOXが12.25%下落し、VIXは28.18で引けました。半導体主導の下落でした。この観測だけで原因や次の動きを断定することはできません。' },
      ],
      related: ['earnings-expected-move', 'options-flow'],
    },
    'earnings-expected-move': {
      slug: 'earnings-expected-move',
      title: '決算前の想定変動幅：米国株が発表後どれだけ動くかの目安',
      desc: '米国株の決算前の想定変動幅の計算方法と、オプション満期までの期間と一日の株価反応の違いを解説します。',
      h1: '決算前の想定変動幅：米国株が発表後どれだけ動くかの目安',
      lead: '米国株は決算発表後に大きく動くことがあります。想定変動幅は発表前のオプション価格に織り込まれた動きの大きさを示し、上昇か下落かは示しません。',
      sections: [
        { h: '計算方法', p: '同じ権利行使価格と満期のアット・ザ・マネー（ATM）のコールとプットの価格を足したATMストラドルを株価で割ります。結果は上下方向の大まかな割合であり、予測や保証された境界ではありません。' },
        { h: '期間の違いを読む', p: 'オプション価格は満期までの動きを反映しますが、ここでの実際の反応は通常取引の終値から翌終値までの一日です。期間は異なります。決算後は不確実性が減ってインプライド・ボラティリティ（IV）が低下することが多く、株価が動いてもオプション価格が下がる場合があります。' },
        { h: '二つの実例', p: 'ブロック（XYZ）の2026年11月3日引け後の発表では、想定±8.8%に対し11月3日から4日の終値間の反応は+15.3%で範囲外でした。データドッグ（DDOG）の11月4日寄り前の発表では、想定±14.5%に対し同じ終値間の反応は−14.4%で範囲内でした。両方とも11月3日のセッションと11月6日満期が想定値の基準です。' },
        { h: 'シーズン累計と限界', p: '2026年10月13日から11月4日の発表について、保存された完全な29銘柄の記録では22銘柄の一日反応が想定範囲内でした。欠落した記録は含まず、全決算銘柄の結果でも将来の保証でもありません。情報提供・教育目的であり、投資助言や売買推奨ではありません。' },
      ],
      related: ['options-flow', 'open-interest'],
    },
  },
};
