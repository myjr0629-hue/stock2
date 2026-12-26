/**
 * 장기 차트의 «액면분할 절벽»을 없앤다.
 *
 * 벤더 일봉의 종가는 분할 «전» 가격 그대로다. NFLX 10:1 분할(2025-11-17)은
 * 1112 → 110 으로 이어져 하루 -90% 폭락처럼 그려졌다(2026-12-27 실측: 1년 차트 12종목).
 *
 * [원칙] 비율을 추측하지 않는다. 벤더 분할 이력에 있는 날짜·비율만 쓰고,
 *   그날의 실제 가격 변화가 그 비율과 맞을 때만 보정한다(이미 보정된 봉을 두 번 나누지 않는다).
 */
export type SplitEvent = { execution_date: string; split_to: number };
type Bar = { date: string; open: number; high: number; low: number; close: number; volume?: number };

/** 이 안의 하루 변화는 분할로 보지 않는다 → 분할 이력을 조회하지 않는다. 5:4 분할(0.8)까지 걸린다. */
const JUMP_LOW = 0.82;
const JUMP_HIGH = 1.22;
/** 분할 비율로 나눈 뒤 남는 «그날의 진짜 움직임» 한도 */
const RESIDUAL = Math.log(1.35);

const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function hasSplitLikeJump(rows: readonly Bar[]): boolean {
    let prev = 0;
    for (const r of rows) {
        if (!ok(r?.close)) continue;
        if (prev > 0 && (r.close / prev < JUMP_LOW || r.close / prev > JUMP_HIGH)) return true;
        prev = r.close;
    }
    return false;
}

/** 오래된 순 일봉을 받아 분할 전 봉을 분할 후 기준으로 맞춘다. 보정할 것이 없으면 받은 배열 그대로. */
export function adjustForSplits<T extends Bar>(rows: T[], splits: readonly SplitEvent[]): T[] {
    const factor = new Array<number>(rows.length).fill(1);
    let touched = false;
    const seen = new Set<string>();
    for (const s of splits) {
        const day = String(s?.execution_date ?? '');
        const to = Number(s?.split_to);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !ok(to) || to === 1 || seen.has(day)) continue;
        seen.add(day);
        const at = rows.findIndex((r) => String(r.date).slice(0, 10) >= day);
        if (at <= 0 || !ok(rows[at].close) || !ok(rows[at - 1].close)) continue;
        const raw = Math.log(rows[at].close / rows[at - 1].close);
        const left = Math.abs(raw + Math.log(to));
        if (left > RESIDUAL || left >= Math.abs(raw)) continue;
        for (let i = 0; i < at; i++) factor[i] *= to;
        touched = true;
    }
    if (!touched) return rows;
    return rows.map((r, i) => factor[i] === 1 ? r : {
        ...r,
        open: r.open / factor[i], high: r.high / factor[i], low: r.low / factor[i], close: r.close / factor[i],
        ...(typeof r.volume === 'number' ? { volume: r.volume * factor[i] } : {}),
    });
}
