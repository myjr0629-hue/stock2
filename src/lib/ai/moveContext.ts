// 확인된 이유가 없을 때 보여 주는 «실측» 한 줄 — 업종 ETF·S&P 500과 전날 등락만 견준다. 원인을 말하지 않는다. 모델 호출 0.
import type { AiLineLocale } from '@/lib/app/watchlistAiLine';
import { isMoveEtf, movePeer } from './watchlistMove';

type Local = Record<AiLineLocale, string>;
export interface ContextFacts {
    ticker: string; date: string; session: string; change: number;
    sector: { symbol: string; change: number } | null; market: number | null;
}
const GROUP: Record<string, Local> = {
    SMH: { ko: '반도체 업종', en: 'Chip stocks', ja: '半導体株' }, XLK: { ko: '기술 업종', en: 'Tech stocks', ja: 'ハイテク株' },
    XLC: { ko: '통신·미디어 업종', en: 'Communication stocks', ja: '通信・メディア株' }, XLF: { ko: '금융 업종', en: 'Financial stocks', ja: '金融株' },
    XLE: { ko: '에너지 업종', en: 'Energy stocks', ja: 'エネルギー株' }, XLU: { ko: '전력·유틸리티 업종', en: 'Utility stocks', ja: '電力・公益株' },
    XLV: { ko: '헬스케어 업종', en: 'Health care stocks', ja: 'ヘルスケア株' }, XLI: { ko: '산업재 업종', en: 'Industrial stocks', ja: '資本財株' },
    XLY: { ko: '경기소비재 업종', en: 'Consumer discretionary stocks', ja: '一般消費財株' }, XLP: { ko: '필수소비재 업종', en: 'Consumer staples stocks', ja: '生活必需品株' },
};
const MARKET: Local = { ko: '시장 전체', en: 'The broad market', ja: '市場全体' };
const MIN_MOVE = 1, FLAT = 0.3, FAR = 4;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const pct = (x: number) => (x < 0 ? '−' : '+') + Math.abs(x).toFixed(2) + '%';
const size = (x: number) => Math.abs(x).toFixed(2) + '%';

/** 화면의 등락률과 반올림까지 같은 값으로만 비교한다. 견줄 값이 없으면 null(줄을 그리지 않는다). */
export function moveContext(f: ContextFacts | null | undefined, prevClose: number | null, market: Local | null = null): Local | null {
    if (!f || !num(f.change) || Math.abs(f.change) < MIN_MOVE || isMoveEtf(f.ticker)) return null;
    const own = f.sector && f.sector.symbol === movePeer(f.ticker) && num(f.sector.change) && GROUP[f.sector.symbol] ? f.sector : null;
    const peer = own ?? (num(f.market) ? { symbol: 'SPY', change: f.market } : null);
    if (!peer) return null;
    const name = own ? GROUP[peer.symbol] : MARKET;
    const up = f.change > 0, closed = f.session === 'closed';
    // 장중 업종 값은 화면의 시세보다 늦을 수 있어 방향만 말한다
    const tag = closed ? `(${peer.symbol} ${pct(peer.change)})` : `(${peer.symbol})`;
    const line: Local = Math.abs(peer.change) < FLAT ? {
        ko: `${name.ko}${tag}${own ? '은' : '는'} 거의 그대로였고, 이 종목이 따로 ${up ? '올랐습니다' : '내렸습니다'}.`,
        en: `${name.en} ${own ? 'were' : 'was'} nearly flat ${tag}, so this move stands apart.`,
        ja: `${name.ja}はほぼ横ばい${tag}で、この銘柄が個別に${up ? '上昇' : '下落'}しました。`,
    } : Math.sign(peer.change) !== Math.sign(f.change) ? {
        ko: `${name.ko}${tag}${own ? '은' : '는'} ${up ? '내렸는데' : '올랐는데'}, 이 종목은 ${up ? '올랐습니다' : '내렸습니다'}.`,
        en: `${name.en} ${up ? 'fell' : 'rose'} ${tag}, while this stock ${up ? 'rose' : 'fell'}.`,
        ja: `${name.ja}は${up ? '下落' : '上昇'}${tag}しましたが、この銘柄は${up ? '上昇' : '下落'}しました。`,
    } : Math.abs(f.change) >= FAR * Math.abs(peer.change) ? {
        ko: `${name.ko}도 ${up ? '올랐지만' : '내렸지만'}${tag}, 이 종목의 폭이 훨씬 컸습니다.`,
        en: `${name.en} ${up ? 'rose' : 'fell'} too ${tag}, but this stock moved far more.`,
        ja: `${name.ja}も${up ? '上昇' : '下落'}${tag}しましたが、この銘柄の値動きははるかに大きくなりました。`,
    } : {
        ko: `${name.ko}도 함께 ${up ? '올랐습니다' : '내렸습니다'}${tag}.`,
        en: `${name.en} ${up ? 'rose' : 'fell'} as well ${tag}.`,
        ja: `${name.ja}もそろって${up ? '上昇' : '下落'}しました${tag}。`,
    };
    // 시장 전체도 같은 방향이고 그 까닭이 확인된 날에는 전날 등락 대신 그 까닭을 잇는다. 이 종목의 원인이라고는 말하지 않는다
    if (market && num(f.market) && Math.abs(f.market) >= FLAT && Math.sign(f.market) === Math.sign(f.change) && Math.sign(peer.change) === Math.sign(f.change) && Math.abs(peer.change) >= FLAT)
        return { ko: line.ko + ' ' + market.ko, en: line.en + ' ' + market.en, ja: line.ja + market.ja };
    if (!num(prevClose) || Math.abs(prevClose) < 2) return line;
    const was = prevClose > 0;
    return {
        ko: line.ko + ` 전 거래일에는 ${size(prevClose)} ${was ? '올랐습니다' : '내렸습니다'}.`,
        en: line.en + ` It ${was ? 'rose' : 'fell'} ${size(prevClose)} the session before.`,
        ja: line.ja + `前営業日は${size(prevClose)}${was ? '上昇' : '下落'}していました。`,
    };
}
