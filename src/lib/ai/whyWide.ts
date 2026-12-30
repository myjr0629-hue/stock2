// 장중에 «왜 움직였나»를 물을 인기 목록 밖 종목 — 거래대금이 크고 3% 넘게 움직인 보통주.
//   무버 계산이 이미 들고 있는 전 종목 시세에서 고른다(추가 조회 없음). 소형 급등주는 넣지 않는다.
import { isEtf } from '@/lib/seo/etfSet';

export const WHY_WIDE_KEY = 'market:movers:why-wide:v1';
export const WHY_WIDE_MAX = 15;
const MAX_AGE = 30 * 60_000;

type Row = { ticker?: string; price?: number; changePercent?: number; value?: number };
export function pickWhyWide(rows: readonly Row[], known: ReadonlySet<string> = new Set()): string[] {
  return rows.filter((r) => {
    const move = Math.abs(Number(r?.changePercent));
    return !!r?.ticker && !known.has(r.ticker) && !isEtf(r.ticker) && Number(r.price) >= 5 && Number(r.value) >= 200e6 && move >= 3 && move <= 50;
  }).sort((a, b) => Number(b.value) - Number(a.value)).slice(0, 60).map((r) => r.ticker!);
}
/** 저장본 읽기 — 30분 넘은 목록은 쓰지 않는다 */
export function freshWhyWide(doc: unknown, now: number): string[] {
  const d = doc as { ts?: number; tickers?: unknown } | null;
  return d && Number.isFinite(d.ts) && now - d.ts! >= -60_000 && now - d.ts! <= MAX_AGE && Array.isArray(d.tickers) ? d.tickers.filter((t): t is string => typeof t === 'string') : [];
}
