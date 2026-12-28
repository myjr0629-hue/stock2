import type { Metadata } from 'next';
import type { Loc } from '@/lib/earningsWeek';
import { prevTradingDate } from '@/lib/marketCalendar';
import { etClock } from '@/lib/marketSession';
import { publicBase } from '@/lib/net/publicBase';
import { EP_LOCALES, mdName, nameWithTicker } from './earningsPage';
import { INDEX_ROBOTS } from './robots';
import type { WhyMove, WhyView } from '@/services/whyPageService';

export const WHY_COPY = {
  en: {
    hub: 'Why U.S. Stocks Moved', intro: 'Stocks with a reported reason for the move, ranked by percentage change in either direction.',
    empty: 'No stock moves have been verified for this session.',
    pre: 'Premarket', reg: 'Regular trading', closed: 'Regular close', sector: 'Sector ETF',
    sources: 'Sources', history: 'Why the stock moved recently',
    next: 'Next earnings report', app: 'See why your own stocks moved', appSub: 'SIGNUM HQ for iPhone and Android · Free to start', faq: 'Frequently asked questions',
    priceQ: 'How much did the stock move?', peerQ: 'How did the sector and market compare?',
    earningsQ: 'When is the next earnings report?', basis: 'vs. the previous close', asOf: 'Report updated',
    note: 'For information only. This is not investment advice.',
  },
  ko: {
    hub: '미국 주식, 왜 움직였나', intro: '기사로 등락 이유를 확인한 종목을 주가 변동 폭이 큰 순서로 모았습니다.',
    empty: '이 거래일에는 기사로 등락 이유를 확인한 종목이 없습니다.',
    pre: '장전 거래', reg: '정규장', closed: '정규장 마감', sector: '업종 ETF',
    sources: '근거 기사', history: '최근 등락 이유',
    next: '다음 실적 발표일', app: '내 종목은 왜 움직였는지 보기', appSub: 'SIGNUM HQ 앱 · 아이폰·안드로이드 · 무료로 시작', faq: '자주 묻는 질문',
    priceQ: '주가는 얼마나 움직였나요?', peerQ: '같은 업종과 시장은 어떻게 움직였나요?',
    earningsQ: '다음 실적 발표는 언제인가요?', basis: '전 거래일 종가 대비', asOf: '기사 확인 시각',
    note: '이 자료는 정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    hub: '米国株の値動きとその理由', intro: '報道で値動きの理由を確認できた銘柄を、騰落率の絶対値が大きい順に掲載しています。',
    empty: 'この取引日は、報道で値動きの理由を確認できた銘柄がありません。',
    pre: '寄り付き前', reg: '通常取引', closed: '通常取引終値', sector: '業種別ETF',
    sources: '出典記事', history: '最近の値動きとその理由',
    next: '次回の決算発表日', app: '自分の銘柄が動いた理由を見る', appSub: 'SIGNUM HQアプリ · iPhone・Android · 無料で始める', faq: 'よくある質問',
    priceQ: '株価はどのくらい動きましたか？', peerQ: '同じ業種や市場全体の値動きは？',
    earningsQ: '次の決算発表はいつですか？', basis: '前営業日終値比', asOf: '記事の確認時刻',
    note: '本ページは情報提供を目的としており、投資助言ではありません。',
  },
};

export const whyPath = (l: Loc, ticker?: string) => '/' + l + '/why' + (ticker ? '/' + ticker : '');
export const whyFeedPath = (l: Loc) => whyPath(l) + '/feed.xml';
export const percent = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
export const earningsSymbol = (ticker: string) => ticker.replace('.', '-');

export function timeET(ms: number, l: Loc) {
  const { date, minutes } = etClock(ms);
  return mdName(date, l) + ' ' + [Math.floor(minutes / 60), minutes % 60].map(x => String(x).padStart(2, '0')).join(':') + ' ET';
}

// 영어 검색에서 실제로 쓰는 이름 — «Advanced Micro Devices» 가 아니라 «why is AMD stock down»으로 찾는다
const SEARCH_NAME: Record<string, string> = {
  GOOGL: 'Google', GOOG: 'Google', META: 'Meta', PLTR: 'Palantir', COIN: 'Coinbase', MU: 'Micron', SMCI: 'Supermicro', ARM: 'Arm',
  BABA: 'Alibaba', JPM: 'JPMorgan', SOFI: 'SoFi', HOOD: 'Robinhood', RIVN: 'Rivian', UBER: 'Uber', ADBE: 'Adobe', COST: 'Costco', F: 'Ford',
  SNAP: 'Snap', RBLX: 'Roblox', DKNG: 'DraftKings', MRVL: 'Marvell', GME: 'GameStop', IONQ: 'IonQ', RGTI: 'Rigetti', OKLO: 'Oklo',
  ANET: 'Arista', UNH: 'UnitedHealth',
};
export const headingName = (ticker: string, l: Loc) => l !== 'en' ? nameWithTicker(earningsSymbol(ticker), l)
  : ticker === 'AMD' ? 'AMD' : SEARCH_NAME[ticker] ? `${SEARCH_NAME[ticker]} (${ticker})` : nameWithTicker(earningsSymbol(ticker), l);

type HeadingView = Pick<WhyView, 'ticker' | 'current' | 'day' | 'now'> & { history?: WhyMove[] };

/** 오늘 이유가 없을 때 제목에 쓸 최근 이유 — 오늘을 포함한 5거래일 안에서, 그날 종가로 방향이 확정된 것만 */
export function recentMove(v: HeadingView): WhyMove | null {
  if (v.current) return null;
  let first = v.day;
  for (let i = 1; i < 5; i++) first = prevTradingDate(first);
  return v.history?.find(h => h.session === 'closed' && h.date >= first) ?? null;
}

/** 이 거래일에는 확인된 이유가 없다는 안내 */
export function noReasonText(v: Pick<WhyView, 'day' | 'now'>, l: Loc) {
  const date = mdName(v.day, l), today = etClock(v.now).date === v.day;
  return {
    en: 'We found no verified news reports explaining this stock’s move ' + (today ? 'today.' : 'on ' + date + '.'),
    ko: (today ? '오늘은' : date + '에는') + ' 이 종목의 주가 움직임을 설명하는 확인된 기사를 찾지 못했습니다.',
    ja: (today ? '本日' : date) + 'は、この銘柄の値動きを説明する報道を確認できませんでした。',
  }[l];
}

export function whyHeading(v: HeadingView, l: Loc): Heading {
  const recent = recentMove(v);
  if (recent) return whyHeading({ ticker: v.ticker, current: recent, day: recent.date, now: v.now }, l);
  const m = v.current, date = mdName(v.day, l), today = etClock(v.now).date === v.day;
  const name = headingName(v.ticker, l);
  if (!m) return {
    title: { en: name + ' Stock Price and Recent Moves', ko: name + ' 주가와 최근 등락 이유', ja: name + 'の株価と最近の値動き' }[l],
    description: noReasonText(v, l),
  };
  const up = m.change > 0, pre = m.session === 'pre';
  const title = {
    en: today && m.session !== 'closed'
      ? 'Why Is ' + name + ' Stock ' + (up ? 'Up' : 'Down') + (pre ? ' in Premarket Trading' : '') + ' Today? ' + date
      : 'Why Did ' + name + ' Stock ' + (up ? 'Rise' : 'Fall') + (today ? ' Today? ' + date : ' on ' + date + '?'),
    ko: name + ' 주가, ' + (today ? '오늘 ' : '') + (pre ? '장전 거래에서 ' : '') + '왜 ' + (up ? '올랐나' : '떨어졌나') + ' · ' + date,
    ja: name + 'の株価は' + (pre ? '寄り付き前に' : '') + 'なぜ' + (up ? '上がった' : '下がった') + '？ ' + date,
  }[l];
  return { title, description: m.text[l] };
}

export type Heading = { title: string; description: string };
export function whyMetadata(l: Loc, heading: Heading, index: boolean, ticker?: string): Metadata {
  const url = (x: Loc) => publicBase() + whyPath(x, ticker);
  // 종목·시장 화면은 자기 폴더의 그림을 쓴다. 모음은 시장 그림을 함께 쓴다
  const images = ticker ? {} : { images: [{ url: publicBase() + whyPath(l, 'market') + '/opengraph-image', width: 1200, height: 630 }] };
  return {
    ...heading, robots: index ? INDEX_ROBOTS : { index: false, follow: true },
    alternates: {
      canonical: url(l), languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, url(x)])), 'x-default': url('en') },
      types: { 'application/rss+xml': publicBase() + whyFeedPath(l) },
    },
    openGraph: { ...heading, type: 'website', siteName: 'SIGNUM HQ', url: url(l), ...images },
    twitter: { ...heading, card: 'summary_large_image', ...images },
  };
}
