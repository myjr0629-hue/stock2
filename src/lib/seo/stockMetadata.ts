import { isEtf } from './etfSet';

/** Inputs come from the public page's freshness checks and company-announced earnings window. */
type StockFacts = {
  price: number | null;
  hasAi: boolean;
  hasNews: boolean;
  earningsDate: string | null; // localized month and day, in US Eastern time
  hasExpectedMove: boolean;
};

export function stockMetadata(locale: string, ticker: string, facts: StockFacts) {
  const { hasAi, hasNews, earningsDate, hasExpectedMove } = facts;
  const etf = isEtf(ticker);
  const date = !etf && earningsDate;
  const move = date && hasExpectedMove;
  const price = facts.price != null && Number.isFinite(facts.price) && facts.price > 0
    ? '$' + facts.price.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(facts.price) ? 0 : 2 })
    : '';
  const why = hasAi || hasNews;
  if (locale === 'ko') {
    const asset = etf ? 'ETF 가격' : '주가';
    const title = [`${ticker} ${asset} 오늘`, hasAi ? '왜 움직였나 AI 한 줄' : '', hasNews && '뉴스', date && '실적일'].filter(Boolean).join(' · ');
    const description = [
      price ? `${ticker} ${asset} 최근값은 ${price}입니다.` : `SIGNUM 앱에서 ${ticker}의 현재 가격을 확인하세요.`,
      hasAi && 'AI 한 줄 해석으로 주가 움직임을 살펴보세요.', hasNews && '관련 뉴스도 함께 확인하세요.',
      date && `미국 현지 실적 발표일은 ${date}입니다.`,
      move ? '고급 지표로 옵션 가격 기준 발표 전 예상 변동폭과 기관 흐름을 살펴보세요.' : '고급 지표로 기관 자금 흐름과 옵션 포지션을 살펴보세요.',
    ].filter(Boolean).join(' ');
    return { title: `${title} | SIGNUM 미국 주식 앱`, description };
  }
  if (locale === 'ja') {
    const asset = etf ? 'ETF価格' : '株価';
    const title = [`${ticker} ${asset} 今日`, hasAi && 'なぜ動いたかAI要約', hasNews && 'ニュース', date && '決算日'].filter(Boolean).join('・');
    const description = [
      price ? `${ticker}の直近の${asset}は${price}です。` : `SIGNUMアプリで${ticker}の${asset}を確認できます。`,
      hasAi && '値動きの背景をAIが一行で要約。', hasNews && '関連ニュースも掲載。',
      date && `決算発表は米国時間${date}の予定です。`,
      move ? '詳しくはオプション価格に基づく決算前の予想変動幅と機関投資家の資金動向も確認できます。' : '詳しくは機関投資家の資金動向とオプションのポジションも確認できます。',
    ].filter(Boolean).join('');
    return { title: `${title} | SIGNUM`, description };
  }

  const asset = etf ? 'ETF' : 'Stock';
  const topics = [hasAi && 'AI', hasNews && 'News', date && 'Earnings'].filter(Boolean).join(', ');
  const title = `${ticker} ${asset} Price Today${why ? ' & Why It Moved' : ''}${topics ? ` — ${topics}` : ''} | SIGNUM`;
  const description = [
    price ? `Latest ${ticker} ${asset.toLowerCase()} price ${price}.` : `Track the ${ticker} ${asset.toLowerCase()} price in the SIGNUM app.`,
    hasAi && 'AI move summary.', hasNews && 'Stock news.',
    date && `Earnings date ${date} ET.`,
    move ? 'Options-implied earnings move and institutional flow.' : 'Explore institutional flow and options positioning.',
  ].filter(Boolean).join(' ');
  return { title, description };
}
