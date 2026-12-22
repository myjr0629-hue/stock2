import type { Loc } from '@/lib/earningsWeek';
import { SECTOR_ETF_KO, SECTOR_NAME_EN, SECTOR_NAME_JA } from '@/lib/ai/sectorLabels';
import { moveLanguageFits } from '@/lib/ai/watchlistMoveGuard';
import { etClock } from '@/lib/marketSession';
import type { WhyMove, WhyView } from '@/services/whyPageService';
import { EP_LOCALES, mdName } from './earningsPage';
import { percent, timeET, WHY_COPY } from './whyPage';

type Text = Record<Loc, string>;
export type MarketReason = { kind: 'futures' | 'close' | 'sector'; at: number; text: Text; sources: WhyMove['sources'] };
export type MarketStock = { move: WhyMove; change: number; at: number };
export type Fund = { ticker: string; quote: WhyView['quote'] };
export type MarketView = {
  day: string; now: number; session: WhyMove['session']; indices: Fund[]; sectors: Fund[];
  stocks: MarketStock[]; reason: MarketReason | null; modified: number | null;
};

export const MARKET_COPY = {
  en: {
    link: 'What moved the U.S. stock market?', none: 'No single cause for the market’s move has been confirmed.',
    indices: 'Major index ETFs', gain: 'Top sector ETF gainers', loss: 'Top sector ETF decliners',
    stocks: 'Stocks in the news', unavailable: 'No data available', empty: 'None among the ETFs with available data.',
    ai: 'AI helped write this summary using the reports cited here.', question: 'How did the major U.S. indexes perform?',
  },
  ko: {
    link: '미국 증시는 왜 움직였나', none: '미국 증시의 움직임을 설명할 단일 원인은 확인되지 않았습니다.',
    indices: '주요 지수 추종 ETF', gain: '상승률 상위 업종 ETF', loss: '하락률 상위 업종 ETF',
    stocks: '등락 이유가 확인된 종목', unavailable: '자료 없음', empty: '시세가 확인된 ETF 중 해당 종목이 없습니다.',
    ai: '인용한 보도를 바탕으로 AI가 작성한 요약입니다.', question: '미국 주요 지수는 얼마나 움직였나요?',
  },
  ja: {
    link: '米国株はなぜ動いた？', none: '米国株の値動きを説明する単一の要因は確認できていません。',
    indices: '主要指数に連動するETF', gain: '上昇率上位の業種別ETF', loss: '下落率上位の業種別ETF',
    stocks: '値動きの理由が分かった銘柄', unavailable: 'データなし', empty: '価格を確認できたETFに該当銘柄はありません。',
    ai: '出典に挙げた報道をもとにAIが要約しました。', question: '米国の主要指数はどのくらい動きましたか？',
  },
};

const names: Record<string, Text> = {
  SPY: { en: 'S&P 500', ko: 'S&P 500', ja: 'S&P 500' },
  QQQ: { en: 'Nasdaq 100', ko: '나스닥 100', ja: 'ナスダック100' },
  DIA: { en: 'Dow Jones Industrial Average', ko: '다우존스 산업평균', ja: 'ダウ工業株30種平均' },
  IWM: { en: 'Russell 2000', ko: '러셀 2000', ja: 'ラッセル2000' },
};
export function fundName(t: string, l: Loc) {
  const ko = SECTOR_ETF_KO[t], en = SECTOR_NAME_EN[ko];
  return (names[t]?.[l] ?? { ko, en, ja: SECTOR_NAME_JA[en] }[l]) + ' (' + t + ')';
}

export function marketDirection(indices: Fund[]) {
  const spy = indices.find(r => r.ticker === 'SPY')?.quote?.change;
  const qqq = indices.find(r => r.ticker === 'QQQ')?.quote?.change;
  if (spy == null || qqq == null) return 'unknown';
  if (spy * qqq <= 0 || Math.max(Math.abs(spy), Math.abs(qqq)) < 0.3 - 1e-10) return 'mixed';
  return spy > 0 ? 'up' : 'down';
}

export function marketHeading(v: MarketView, l: Loc) {
  const d = mdName(v.day, l), today = etClock(v.now).date === v.day;
  const direction = marketDirection(v.indices), up = direction === 'up', mixed = direction === 'mixed';
  const title = mixed || direction === 'unknown' ? {
    en: 'US Stock Market' + (today ? ' Today' : '') + (mixed ? ': Mixed' : '') + ' · ' + d,
    ko: '미국 증시' + (mixed ? ', 뚜렷한 방향 없이 등락' : '') + ' · ' + d,
    ja: '米国株' + (mixed ? '、方向感に乏しい展開' : '') + ' · ' + d,
  }[l] : {
    en: today ? 'Why Is the Stock Market ' + (up ? 'Up' : 'Down') + ' Today? ' + d
      : 'Why Did the Stock Market ' + (up ? 'Rise' : 'Fall') + ' on ' + d + '?',
    ko: '미국 증시, ' + (today ? '오늘 ' : '') + '왜 ' + (up ? '올랐나' : '떨어졌나') + ' · ' + d,
    ja: '米国株は' + (today ? '今日' : '') + 'なぜ' + (up ? '上がった' : '下がった') + '？ ' + d,
  }[l];
  return { title, description: v.reason?.text[l] ?? MARKET_COPY[l].none };
}

export function reasonContext(reason: MarketReason, l: Loc) {
  if (reason.kind === 'futures') return {
    en: 'This was the reported driver of the move in Nasdaq futures.',
    ko: '나스닥 선물의 등락 배경으로 보도된 내용입니다.',
    ja: 'ナスダック先物の値動きの背景として報じられました。',
  }[l];
  if (reason.kind === 'close') return {
    en: 'The closing report cited this news as context. A direct link to the market move is unconfirmed.',
    ko: '장 마감 리포트가 짚은 배경입니다. 증시 등락과의 직접적인 인과관계는 확인되지 않았습니다.',
    ja: '取引終了後のレポートが取り上げた材料です。相場との直接の因果関係は確認されていません。',
  }[l];
  return {
    en: 'Reports linked moves in at least three stocks in the sector to the same event.',
    ko: '같은 업종에서 3개 이상 종목이 이 소식에 움직인 것으로 보도됐습니다.',
    ja: '同じ業種で少なくとも3銘柄の値動きにこの材料が影響したと報じられました。',
  }[l];
}

export function marketSummary(v: MarketView, l: Loc) {
  return [WHY_COPY[l][v.session], WHY_COPY[l].basis, ...v.indices.flatMap(({ ticker, quote }) =>
    quote ? [fundName(ticker, l) + ' ' + percent(quote.change) + ' (' + timeET(quote.at, l) + ')'] : [])].join(' · ');
}

export function rankedFunds(v: MarketView, sign: 1 | -1) {
  return v.sectors.filter((f): f is Fund & { quote: NonNullable<Fund['quote']> } => !!f.quote && sign * f.quote.change > 0)
    .sort((a, b) => sign * (b.quote.change - a.quote.change)).slice(0, 3);
}

const jargon = /\b(?:gamma|max[ -]?pain|dark[ -]?pools?)\b|감마|맥스\s*페인|다크\s*풀|ガンマ|マックス[・\s]?ペイン|ダーク[・\s]?プール/i;
export function publishable(text: Text, change: number) {
  return EP_LOCALES.every(l => text[l]?.trim() && moveLanguageFits(text[l], change) && !jargon.test(text[l].normalize('NFKC')));
}

// 검증 단계에서 같은 사건으로 판정한 인용 기사끼리만 묶는다. 매체가 다르면
// 등락 표현을 뺀 원인 절 전체가 일치해야 한다. 주제 낱말 일부만으로는 합치지 않는다.
function eventKeys(m: WhyMove) {
  const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const keys = m.sources.map(a => 'article/' + normalize(a.title));
  const clause = normalize(m.text.en).match(/\b(?:after|because|following|as) (.+?)(?:[.;]$|; |, (?:and |dragging |weighing |lifting ))/u)?.[1];
  if (m.sector && clause && clause.split(' ').length >= 5) keys.push('cause/' + clause);
  return keys;
}

// 그 업종이 오늘 지수와 같은 방향으로 11개 업종 가운데 가장 크게 움직였는가
function leads(symbol: string | undefined, sectors: Fund[], direction: ReturnType<typeof marketDirection>) {
  if (direction !== 'up' && direction !== 'down') return false;
  const sign = direction === 'up' ? 1 : -1, etf = symbol === 'SMH' ? 'XLK' : symbol;
  const quoted = sectors.filter(f => f.quote);
  const top = quoted.sort((a, b) => sign * (b.quote!.change - a.quote!.change))[0];
  return quoted.length >= 8 && top.ticker === etf && sign * top.quote!.change >= 1;
}

export function sectorReason(stocks: MarketStock[], direction: ReturnType<typeof marketDirection>, sectors: Fund[] = []): MarketReason | null {
  const groups = new Map<string, Map<string, WhyMove>>();
  for (const { move: m, change } of stocks) {
    if (m.cause !== 'sector' || (direction !== 'mixed' && direction !== (change > 0 ? 'up' : 'down'))) continue;
    for (const key of eventKeys(m)) {
      const id = [m.date, m.session, Math.sign(change), m.sector?.symbol, key].join('/');
      const group = groups.get(id) ?? new Map<string, WhyMove>();
      group.set(m.ticker, m);
      groups.set(id, group);
    }
  }
  const largest = [...groups.values()].sort((a, b) => b.size - a.size)[0];
  if (!largest || largest.size < 3) return null;
  const moves = [...largest.values()];
  // 종목이 적을 때는 그 업종이 지수를 이끈 날에만 시장 이야기로 쓴다
  if (moves.length < 5 && !leads(moves[0].sector?.symbol, sectors, direction)) return null;
  const sources = new Map(moves.flatMap(m => m.sources.map(a => [a.title, a] as const)));
  return { kind: 'sector', text: moves[0].text, at: Math.max(...moves.map(m => m.at)), sources: [...sources.values()] };
}
