import { isFieldMissing } from '@/lib/app/intelMissing';

/** 인텔 섹터 카드의 «주도 종목» 판정(순수 함수) — 2026-12-27 */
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
