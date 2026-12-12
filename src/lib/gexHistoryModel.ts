import { isGuardianSnapshotRow } from './app/intelOptionsBasis';
import { GAMMA_SIGN, gammaRegimeFromNet } from './gammaModel';
import { etDateOf, isNonTradingDay } from './marketCalendar';

// Key provenance is available only to readers of intrinio:gex:bf:*.
// A date, GEX magnitude, regime string or wall midpoint alone proves nothing.
function multiplier(row: any, intrinio: boolean): 1 | -1 | null {
    if (row.signConvention != null) {
        if (row.signConvention === GAMMA_SIGN) return 1;
        return row.signConvention === 'CALL_NEG_PUT_POS' ? -1 : null;
    }
    const source = row.producer ?? row._source ?? row.levelsProducer ?? row.source;
    if (source === 'harvest_lambda' || source === 'aws-backfill-history') return 1;
    if (row.modelVersion === 3 || source === 'structure:v3' || row.gexBasis === 'structure_v3') return 1;
    if (row.modelVersion != null && row.modelVersion !== 2) return null;
    if (intrinio || source === 'intrinio-gex-backfill' || source === 'structure' || source === 'structureService'
        || source === 'structure-build' || source === 'structure:v2' || row.gexBasis === 'structure_v2'
        || source === 'lambda-harvest') return -1;
    if (source != null) return null;
    // Unmarked DynamoDB rows. Compare the actual PutCommand schemas:
    // scripts/lambda-harvest/index.js:792 weekly expiry + squeeze + ATM IV
    // harvest_lambda/index.js:484 all expiries + volume + skew + implied move.
    // The smaller AWS backfill and cron shapes lack decisive provenance.
    if (![row.totalContracts, row.totalCallOI, row.totalPutOI].every(Number.isFinite)) return null;
    if ('expiration' in row && 'squeezeScore' in row && 'atmIv' in row && !('optionVolume' in row)) return -1;
    if (!('expiration' in row) && 'optionVolume' in row && 'ivSkew' in row && 'impliedMovePct' in row) return 1;
    return null;
}

export function normalizedGex<T extends object>(row: T, intrinio = false) {
    const r: any = row;
    if (!r || isGuardianSnapshotRow(r)) return null;
    const value = r.gex ?? r.netGex;
    const sign = multiplier(r, intrinio);
    if (!sign || !Number.isFinite(value)) return null;
    const gex: number = value === 0 ? 0 : sign * value;
    const regime = gammaRegimeFromNet(gex);
    const gammaRegime: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' = regime === 'long' ? 'POSITIVE' : regime === 'short' ? 'NEGATIVE' : 'NEUTRAL';
    return { ...row, ...('netGex' in r ? { netGex: gex } : {}), gex, gammaRegime, signConvention: GAMMA_SIGN };
}

export function gexHistoryRows<T extends object>(rows: readonly T[]): T[] {
    return rows.flatMap(row => normalizedGex(row) ?? []);
}

/** Last valid observation on each ET trading day, independent of query order. */
export function dailyGex<T extends { timestamp: number }>(rows: readonly T[]): T[] {
    const days = new Map<string, T>();
    for (const row of gexHistoryRows(rows)) {
        if (!Number.isFinite(row.timestamp) || row.timestamp <= 0) continue;
        const day = etDateOf(row.timestamp);
        if (isNonTradingDay(day) || (days.get(day)?.timestamp ?? 0) >= row.timestamp) continue;
        days.set(day, row);
    }
    return [...days.values()].sort((a, b) => a.timestamp - b.timestamp);
}
