import { isFieldMissing, measuredOrNull } from '@/lib/app/intelMissing';

/**
 * 인텔 섹터 카드 · 종목 행의 «WHALE»·«주도 종목» 판정(순수 함수) — 2026-12-27
 *
 * WHALE: 이 지수는 50 을 «중립»으로 두고 순 프리미엄이 방향을 정한다(다크풀은 방향 정보가 없다).
 *   순 프리미엄이 없으면 계산기는 언제나 50 을 돌려준다 — «중립으로 쟀다»가 아니라 «재료가 없다»이다.
 *   그 50 을 그대로 그려 섹터 10개가 전부 «WHALE 50» 이었다. 재료가 없으면 null → 화면은 «—».
 */
export function measuredWhale(q: { whaleIndex?: number | null; netPremium?: number | null; missingFields?: readonly string[] | null } | null | undefined): number | null {
    if (!q) return null;
    const w = q.whaleIndex;
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return null;
    return measuredOrNull(q, 'netPremium') ? w : null;   // null(못 잼)·0(아직 채워지지 않은 칸) 모두 방향이 없다
}

type LeadRow = { alphaScore?: number | null; changePct?: number | null; missingFields?: readonly string[] | null };

/**
 * 섹터의 «주도 종목» — 섹터가 오른(내린) 날에는 «같은 방향으로 움직인 종목» 안에서만 고른다.
 *   점수 높은 순 → 같으면 섹터 방향으로 더 많이 움직인 순. 같은 방향 종목이 없거나 섹터 등락을 모르면 예전 기준(점수 → 변동 폭).
 */
export function pickLeadStock<T extends LeadRow>(quotes: readonly T[], sectorChange: number | null | undefined): T | null {
    if (!quotes.length) return null;
    const dir = typeof sectorChange === 'number' && Number.isFinite(sectorChange) ? Math.sign(sectorChange) : 0;
    const move = (q: T) => (isFieldMissing(q, 'changePct') ? 0 : (q.changePct as number));
    const aligned = dir === 0 ? [] : quotes.filter(q => move(q) * dir > 0);
    const pool = aligned.length ? aligned : quotes;
    return [...pool].sort((a, b) => ((b.alphaScore || 0) - (a.alphaScore || 0)) || (Math.abs(move(b)) - Math.abs(move(a))))[0];
}
