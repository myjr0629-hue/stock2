import { PREWARM_TICKERS } from '../popularTickers';

export const moveKey = (ticker: string, date: string) => 'wl-ai:move:v2:' + date + ':' + ticker;

// 많이 담지만 인기 목록에 없는 종목 — 빠지면 장전 글에 머문다
const ALSO_HELD = ['MRVL', 'SNDK', 'RKLB', 'ASTS', 'IONQ', 'RGTI', 'OKLO', 'VST', 'NVO', 'SPCX', 'ANT'];
export const MOVE_TICKERS = [...ALSO_HELD, ...PREWARM_TICKERS];

// 검증 단계에서 같은 사건으로 판정한 인용 기사끼리만 묶는다. 매체가 다르면
// 등락 표현을 뺀 원인 절 전체가 일치해야 한다. 주제 낱말 일부만으로는 합치지 않는다.
export function moveEventKeys(sources: readonly { title: string }[], en: string, hasSector: boolean) {
  const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const keys = sources.map(a => 'article/' + normalize(a.title));
  const clause = normalize(en).match(/\b(?:after|because|following|as) (.+?)(?:[.;]$|; |, (?:and |dragging |weighing |lifting ))/u)?.[1];
  if (hasSector && clause && clause.split(' ').length >= 5) keys.push('cause/' + clause);
  return keys;
}
