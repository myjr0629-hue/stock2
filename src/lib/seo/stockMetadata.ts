import { isEtf } from './etfSet';
import { tickerName } from '@/lib/app/tickerNames';
import { companyNames } from './earningsPage';

// 앱 이름표에 없는 종목은 공개 실적 화면의 이름을 쓴다(12/29 GM·페덱스·앤트로픽 등 437곳이 티커만 나왔다).
function publicName(ticker: string, loc: 'en' | 'ko' | 'ja'): string {
  const name = tickerName(ticker, loc)
    || (companyNames(ticker)?.[loc] ?? '').replace(/ \((?:The|Class \w)\)$/, '').replace(/,? (?:Inc\.?|Incorporated|Corporation|Corp\.?|Company|plc|N\.V\.|Ltd\.?|Limited)$/i, '');
  return name.toUpperCase() === ticker || name.length > 33 ? '' : name;
}

/** Inputs come from the public page's freshness checks and company-announced earnings window. */
type StockFacts = {
  price: number | null;
  hasAi: boolean;
  hasNews: boolean;
  earningsDate: string | null; // localized month and day, in US Eastern time
  hasExpectedMove: boolean;
  /** 지금 판본의 맥스페인이 화면에 있는가 — 영어 제목·설명에만 쓴다(숫자는 검색 결과에 며칠씩 남으므로 싣지 않는다) */
  hasMaxPain?: boolean;
};

export function stockMetadata(locale: string, ticker: string, facts: StockFacts) {
  const { hasAi, hasNews, earningsDate, hasExpectedMove } = facts;
  const etf = isEtf(ticker);
  const date = !etf && earningsDate;
  const move = date && hasExpectedMove;
  const usd = (v: number | null | undefined) => v != null && Number.isFinite(v) && v > 0
    ? '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(v) ? 0 : 2 })
    : '';
  const price = usd(facts.price);
  const why = hasAi || hasNews;
  // 2026-12-27 한국어·일본어 — 사람은 «펩시코 주가»로 찾는데 제목에 티커만 있었다(ko 28일 노출 213·클릭 0). 이름표에 없는 종목은 그대로.
  const localName = locale === 'ko' || locale === 'ja' ? publicName(ticker, locale) : '';
  const named = !localName || localName === ticker ? '' : etf ? `${ticker}(${localName})` : `${localName}(${ticker})`;
  const subject = named || ticker;
  const nameHasEtf = etf && !!named && localName.includes('ETF');
  if (locale === 'ko') {
    const asset = nameHasEtf ? '가격' : etf ? 'ETF 가격' : '주가';
    const titleOf = (ai: boolean) => [`${subject} ${asset} 오늘`, ai ? '왜 움직였나 AI 한 줄' : '', hasNews && '뉴스', date && '실적일'].filter(Boolean).join(' · ');
    // 이름이 길면 AI 문구부터 뺀다
    const title = titleOf(hasAi).length <= 58 ? titleOf(hasAi) : titleOf(false);
    const description = [
      price ? `${subject} ${asset} 최근값은 ${price}입니다.` : `SIGNUM 앱에서 ${subject}의 현재 가격을 확인하세요.`,
      hasAi && 'AI 한 줄 해석으로 주가 움직임을 살펴보세요.', hasNews && '관련 뉴스도 함께 확인하세요.',
      date && `미국 현지 실적 발표일은 ${date}입니다.`,
      move ? '고급 지표로 옵션 가격 기준 발표 전 예상 변동폭과 기관 흐름을 살펴보세요.' : '고급 지표로 기관 자금 흐름과 옵션 포지션을 살펴보세요.',
    ].filter(Boolean).join(' ');
    return { title: `${title} | SIGNUM 미국 주식 앱`, description };
  }
  if (locale === 'ja') {
    const asset = nameHasEtf ? '価格' : etf ? 'ETF価格' : '株価';
    const titleOf = (ai: boolean) => [`${subject} ${asset} 今日`, ai && 'なぜ動いたかAI要約', hasNews && 'ニュース', date && '決算日'].filter(Boolean).join('・');
    // 이름이 길면 AI 문구부터 뺀다
    const title = titleOf(hasAi).length <= 58 ? titleOf(hasAi) : titleOf(false);
    const description = [
      price ? `${subject}の直近の${asset}は${price}です。` : `SIGNUMアプリで${subject}の${asset}を確認できます。`,
      hasAi && '値動きの背景をAIが一行で要約。', hasNews && '関連ニュースも掲載。',
      date && `決算発表は米国時間${date}の予定です。`,
      move ? '詳しくはオプション価格に基づく決算前の予想変動幅と機関投資家の資金動向も確認できます。' : '詳しくは機関投資家の資金動向とオプションのポジションも確認できます。',
    ].filter(Boolean).join('');
    return { title: `${title} | SIGNUM`, description };
  }

  // 2026-12-26 «smh» 검색에 주 5,045번 노출(7.9위)되고 클릭 0 — 무슨 종목인지·지금 얼마인지·무엇을 보여 주는지를 사람 문장으로 쓴다.
  const asset = etf ? 'ETF' : 'Stock';
  const name = publicName(ticker, 'en');
  const topics = [hasAi && 'AI', hasNews && 'News', date && 'Earnings'].filter(Boolean).join(', ');
  const titleOf = (n: boolean, t: boolean) =>
    `${ticker} ${asset} Price Today${n && name ? ` (${name})` : ''}${why ? ' & Why It Moved' : ''}${t && topics ? ` — ${topics}` : ''} | SIGNUM`;
  // 길면 꼬리(주제)부터, 그다음 이름을 뺀다. 실적이 가까우면 «Earnings» 가 이름보다 먼저다
  const plain = [titleOf(true, true), ...(date ? [] : [titleOf(true, false)])].find((x) => x.length <= 65) ?? titleOf(false, true);
  // 2026-12-26 영어 종목 화면에 오는 검색어는 «nokia max pain» 꼴이 대부분인데 제목에 그 말이 없었다 — 가격 먼저, 맥스페인은 그다음
  const levelTitle = (n: boolean) => `${n && name ? `${ticker} (${name})` : ticker}${etf ? (n && /ETF/.test(name) ? '' : ' ETF') : ' Stock'} Price, Max Pain${date ? ', Earnings' : ''}${why ? ' & Why It Moved' : ''} | SIGNUM`;
  const title = facts.hasMaxPain ? (levelTitle(true).length <= 65 ? levelTitle(true) : levelTitle(false)) : plain;
  const who = name ? `${ticker} (${name})` : ticker;
  const description = [
    price ? `${who} ${etf ? '' : 'stock '}price: ${price}.` : `Track the ${who} ${etf ? '' : 'stock '}price.`,
    why && `See why it moved${hasAi && hasNews ? ', with news and an AI read' : hasNews ? ', with the news behind it' : ', with an AI read'}.`,
    date && `Earnings: ${date} ET.`,
    move ? 'Options-implied move and institutional flow.'
      : facts.hasMaxPain ? 'Current max pain, options walls and institutional flow.' : 'Options levels and institutional flow.',
  ].filter(Boolean).join(' ');
  return { title, description };
}
