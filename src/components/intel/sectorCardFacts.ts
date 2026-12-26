import { isFieldMissing, measuredOrNull } from '@/lib/app/intelMissing';

/**
 * 인텔 섹터 카드 · 종목 행의 «WHALE» 판정(순수 함수) — 2026-12-27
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
