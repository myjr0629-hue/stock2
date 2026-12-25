import { isEtf } from './etfSet';
import { tickerName } from '@/lib/app/tickerNames';

/** Inputs come from the public page's freshness checks and company-announced earnings window. */
type StockFacts = {
  price: number | null;
  hasAi: boolean;
  hasNews: boolean;
  earningsDate: string | null; // localized month and day, in US Eastern time
  hasExpectedMove: boolean;
  /** 지금 판본의 맥스페인만(지난 값은 넘기지 않는다) — 영어 설명에만 쓴다 */
  maxPain?: number | null;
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

  // 2026-12-26 «smh» 검색에 주 5,045번 노출(7.9위)되고 클릭 0 — 무슨 종목인지·지금 얼마인지·무엇을 보여 주는지를 사람 문장으로 쓴다.
  const asset = etf ? 'ETF' : 'Stock';
  const name = tickerName(ticker, 'en');
  const topics = [hasAi && 'AI', hasNews && 'News', date && 'Earnings'].filter(Boolean).join(', ');
  const titleOf = (n: boolean, t: boolean) =>
    `${ticker} ${asset} Price Today${n && name ? ` (${name})` : ''}${why ? ' & Why It Moved' : ''}${t && topics ? ` — ${topics}` : ''} | SIGNUM`;
  // 길면 꼬리(주제)부터, 그다음 이름을 뺀다. 실적이 가까우면 «Earnings» 가 이름보다 먼저다
  const title = [titleOf(true, true), ...(date ? [] : [titleOf(true, false)])].find((x) => x.length <= 65) ?? titleOf(false, true);
  const who = name ? `${ticker} (${name})` : ticker;
  const maxPain = facts.maxPain && facts.maxPain > 0 ? '$' + facts.maxPain.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '';
  const description = [
    price ? `${who} ${etf ? '' : 'stock '}price: ${price}.` : `Track the ${who} ${etf ? '' : 'stock '}price.`,
    why && `See why it moved${hasAi && hasNews ? ', with news and an AI read' : hasNews ? ', with the news behind it' : ', with an AI read'}.`,
    date && `Earnings: ${date} ET.`,
    move ? 'Options-implied move and institutional flow.'
      : maxPain ? `Max pain ${maxPain}, options walls and institutional flow.` : 'Options levels and institutional flow.',
  ].filter(Boolean).join(' ');
  return { title, description };
}
