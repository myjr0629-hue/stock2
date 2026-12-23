// 첫 화면 «왜 움직였나» 카드 — 서버 응답 모양과 화면 규칙(순수 모듈).
// 이미 저장된 «확인된 이유»(wl-ai:move)와, 그 글을 쓴 순간에 함께 잰 같은 업종 ETF·S&P 500 등락만 쓴다. 새 AI 호출·시세 호출 0.
import { etClock } from '@/lib/marketSession';
import type { WlLocale } from '@/lib/app/watchlistInsights';

export interface WhyBoardRow {
  t: string;
  /** 거래일(YYYY-MM-DD, ET) */
  date: string;
  session: 'pre' | 'reg' | 'closed';
  /** 등락·비교값을 잰 시각 */
  at: number;
  /** 이 시각부터 그리지 않는다 */
  until: number;
  ch: number;
  why: string;
  /** 같은 업종 ETF — 재지 못했으면 null */
  sector: { s: string; ch: number } | null;
  /** S&P 500(SPY) — 재지 못했으면 null */
  market: number | null;
  /** 업종 전체가 움직인 이유면 그 업종 — 같은 이야기를 여러 종목으로 되풀이하지 않으려고 */
  group: string | null;
  /** 근거 기사 매체(최대 2곳) */
  src: string[];
  /** 오늘 글이면 true — 직전 거래일의 마감 글이면 false(날짜를 함께 보인다) */
  today: boolean;
}
export interface WhyBoard { on: boolean; rows: WhyBoardRow[] }

export const WHY_BOARD_MAX = 5;

const SECTOR: Record<string, [ko: string, en: string, ja: string]> = {
  SMH: ['반도체', 'Chips', '半導体'], XLK: ['기술주', 'Tech', 'ハイテク'], XLC: ['커뮤니케이션', 'Communication', '通信'],
  XLY: ['임의소비재', 'Consumer', '一般消費財'], XLE: ['에너지', 'Energy', 'エネルギー'], XLF: ['금융', 'Financials', '金融'],
  XLV: ['헬스케어', 'Health care', 'ヘルスケア'], XLI: ['산업재', 'Industrials', '資本財'], XLB: ['소재', 'Materials', '素材'],
  XLP: ['필수소비재', 'Staples', '生活必需品'], XLRE: ['부동산', 'Real estate', '不動産'], XLU: ['유틸리티', 'Utilities', '公益'],
  HACK: ['사이버보안', 'Cybersecurity', 'セキュリティ'], ICLN: ['클린에너지', 'Clean energy', 'クリーンエネルギー'],
};
const at3 = (loc: WlLocale) => (loc === 'ko' ? 0 : loc === 'en' ? 1 : 2);
/** 모르는 ETF 는 이름을 지어내지 않는다 — null 이면 업종 줄이 없다 */
export const sectorLabel = (s: string, loc: WlLocale): string | null => SECTOR[s]?.[at3(loc)] ?? null;

export const WHY_BOARD_COPY = {
  ko: { title: '왜 움직였나', source: '근거', aria: 'AI가 기사로 확인해 쓴 글', pre: '장전', close: '종가', share: (t: string) => `${t} 공유`, open: (t: string) => `${t} 자세히 보기` },
  en: { title: 'Why it moved', source: 'Source', aria: 'Written by AI from news reports', pre: 'Premarket', close: 'close', share: (t: string) => `Share ${t}`, open: (t: string) => `Open ${t}` },
  ja: { title: '動いた理由', source: '出典', aria: 'AIが報道をもとに書いた文', pre: '寄り付き前', close: '終値', share: (t: string) => `${t} を共有`, open: (t: string) => `${t} の詳細を見る` },
} as const;

/** «12/23 11:25 ET» · «장전 12/23 08:10 ET» · «12/22 종가» */
export function whyBoardStamp(r: Pick<WhyBoardRow, 'date' | 'session' | 'at'>, loc: WlLocale): string {
  const c = WHY_BOARD_COPY[loc], md = `${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8, 10))}`;
  if (r.session === 'closed') return `${md} ${c.close}`;
  const m = etClock(r.at).minutes;
  const hm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${r.session === 'pre' ? c.pre + ' ' : ''}${md} ${hm} ET`;
}

/** 화면에 보이는 소수 둘째 자리로 계산한다 — 막대 옆 숫자를 빼면 이 문장이 나와야 한다 */
const r2 = (x: number) => Math.round(x * 100) / 100;

/** 업종(없으면 S&P 500)과 견준 한 줄. 잰 숫자의 뺄셈일 뿐 원인을 말하지 않는다. */
export function whyBoardCompare(r: Pick<WhyBoardRow, 'ch' | 'sector' | 'market'>, loc: WlLocale): string | null {
  const label = r.sector && sectorLabel(r.sector.s, loc);
  const base = label ? r.sector!.ch : r.market;
  if (base == null || !Number.isFinite(base) || !Number.isFinite(r.ch) || !r2(r.ch)) return null;
  const s = r2(r.ch), g = r2(base), up = s > 0;
  const name = label || 'S&P 500';
  const en = label ? (r.sector!.s === 'SMH' ? 'chip stocks' : `the ${label.toLowerCase()} sector`) : 'the S&P 500';
  if (g && Math.sign(g) !== Math.sign(s)) {
    return loc === 'ko' ? `${name}${label ? ' 업종' : ''}과 반대로 ${up ? '올랐습니다' : '내렸습니다'}`
      : loc === 'ja' ? `${name}とは逆に${up ? '上昇' : '下落'}`
      : `${up ? 'Up' : 'Down'} while ${en} ${en === 'chip stocks' ? 'were' : 'was'} ${up ? 'down' : 'up'}`;
  }
  const d = Math.abs(s) - Math.abs(g), gap = Math.abs(d).toFixed(1);
  if (gap === '0.0' || gap === '0.1') {
    return loc === 'ko' ? `${name}${label ? ' 업종' : ''}과 비슷하게 ${up ? '올랐습니다' : '내렸습니다'}`
      : loc === 'ja' ? `${name}とほぼ同じ${up ? '上昇' : '下落'}率`
      : `${up ? 'Up' : 'Down'} about as much as ${en}`;
  }
  return loc === 'ko' ? `${name}${label ? ' 업종' : ''}보다 ${gap}%p ${d > 0 ? '더' : '덜'} ${up ? '올랐습니다' : '내렸습니다'}`
    : loc === 'ja' ? `${name}より${gap}ポイント${d > 0 ? '大きく' : '小さく'}${up ? '上昇' : '下落'}`
    : `${up ? 'Up' : 'Down'} ${gap} points ${d > 0 ? 'more' : 'less'} than ${en}`;
}

/**
 * 내 종목의 오늘 이유 → 오늘 크게 움직인 종목 → (모자랄 때만) 직전 거래일. 같은 묶음 안은 서버 순서(변동 폭) 그대로.
 * 업종 전체의 이유는 하루에 한 종목만 대표로 싣는다(내 종목은 모두 싣는다).
 */
export function pickWhyBoard(rows: readonly WhyBoardRow[], mine: readonly string[], now: number, max = WHY_BOARD_MAX): WhyBoardRow[] {
  const own = new Set(mine);
  const rank = (r: WhyBoardRow) => (r.today ? 0 : 2) + (own.has(r.t) ? 0 : 1);
  const told = new Set<string>();
  return rows.filter((r) => r.until > now).map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r)
    .filter((r) => {
      const key = r.group && r.date + r.group;
      if (key && told.has(key) && !own.has(r.t)) return false;
      if (key) told.add(key);
      return true;
    }).slice(0, max);
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** 응답 검사 — 모양이 다른 줄은 버린다 */
export function parseWhyBoard(j: unknown): WhyBoard {
  const o = j as Partial<WhyBoard> | null;
  if (o?.on !== true || !Array.isArray(o.rows)) return { on: false, rows: [] };
  return { on: true, rows: o.rows.filter((r) => !!r && /^[A-Z][A-Z0-9.]{0,6}$/.test(r.t) && /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
    ['pre', 'reg', 'closed'].includes(r.session) && num(r.at) && num(r.until) && num(r.ch) && typeof r.why === 'string' && !!r.why.trim() &&
    (r.sector === null || (typeof r.sector?.s === 'string' && num(r.sector.ch))) && (r.market === null || num(r.market)) &&
    (r.group === null || typeof r.group === 'string') && Array.isArray(r.src) && typeof r.today === 'boolean') };
}
