// Weekly Intrinio EOD and all-expiry Harvest observations are separate series.
import { normalizedGex, gexHistoryRows } from './gexHistoryModel';

/** 복원 저장소의 한 점 */
export interface BackfillPoint {
    date: string;              // YYYY-MM-DD (ET 거래일)
    gex: number;
    expiration: string;
    contracts: number;
    callOI: number;
    putOI: number;
    price: number;
}

/** 병합 결과의 한 점 — 라이브 스키마에 source 만 얹는다 */
export interface MergedGexPoint {
    signConvention?: string;
    producer?: string;
    ticker: string;
    timestamp: number;
    gex: number;
    flipLevel: number | null;
    callWall: number | null;
    putFloor: number | null;
    maxPain: number | null;
    price: number;
    gammaRegime: string;
    source: "live" | "backfill";
    /** 복원분만 — 어느 만기를 기준으로 되돌렸는지 */
    expiration?: string;
    contracts?: number;
}

/** UTC 밀리초 → ET 날짜(YYYY-MM-DD) */
export function etDateOfMs(ms: number): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(ms));
}

/**
 * ET 거래일의 16:00(정규장 마감) 을 UTC 밀리초로.
 *
 * ⚠️ 서머타임을 상수로 박지 않는다. 20:00 UTC 로 가정하면 겨울(EST)에
 *    15:00 ET 가 되어 «마감 전» 시각에 마감 값이 찍힌다. 실제 오프셋을
 *    타임존에서 되읽어 보정한다.
 */
export function etCloseMs(date: string): number {
    const [y, m, d] = date.split("-").map(Number);
    if (!y || !m || !d) return NaN;
    // 일단 UTC 20:00 으로 두고, 그 순간 ET 가 몇 시인지 물어 차이만큼 민다
    let guess = Date.UTC(y, m - 1, d, 20, 0, 0);
    for (let i = 0; i < 2; i++) {
        const etHour = Number(
            new Intl.DateTimeFormat("en-US", {
                timeZone: "America/New_York", hour: "2-digit", hour12: false,
            }).format(new Date(guess))
        );
        if (etHour === 16) break;
        guess += (16 - etHour) * 3600_000;
    }
    return guess;
}


export function mergeGexHistory(
    ticker: string,
    live: any[],
    bf: BackfillPoint[],
    sinceMs: number,
    series: 'auto' | 'harvest' | 'intrinio' = 'auto'
): { data: MergedGexPoint[]; filled: number } {
    if (series !== 'intrinio') {
        const data = gexHistoryRows(live ?? []).map(p => ({ ...p, source: 'live' as const }));
        if (data.length || series === 'harvest') return { data: data.sort((a, b) => a.timestamp - b.timestamp), filled: 0 };
    }
    const out: MergedGexPoint[] = [];
    let filled = 0;
    for (const raw of bf || []) {
        const p = normalizedGex(raw, true);
        if (!p?.date || !Number.isFinite(p.gex)) continue;
        const ts = etCloseMs(p.date);
        if (!Number.isFinite(ts) || ts < sinceMs || ts > Date.now()) continue;
        out.push({
            ticker,
            timestamp: ts,
            gex: p.gex,
            // 복원분은 GEX 만 되돌린다. 플립/월/맥스페인은 라이브 파이프라인의
            // 다른 입력이 있어야 만들 수 있다 — 없는 것을 지어내지 않는다.
            flipLevel: null, callWall: null, putFloor: null, maxPain: null,
            price: p.price,
            gammaRegime: p.gammaRegime, signConvention: p.signConvention,
            source: "backfill", producer: "intrinio-gex-backfill",
            expiration: p.expiration,
            contracts: p.contracts,
        });
        filled++;
    }

    out.sort((a, b) => a.timestamp - b.timestamp);
    return { data: out, filled };
}
