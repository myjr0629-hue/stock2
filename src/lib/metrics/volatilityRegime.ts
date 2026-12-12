import { gammaLabel } from '../gammaModel';
import { finite, percent, positive, type Metric } from './contract';
import { squeezeRiskOf } from './squeeze';
import { flipDistance } from './percentile';
import { isFailedSection } from './observation';

export interface RegimeInputs {
    netGex?: number | null;
    gammaFlipLevel?: number | null;
    underlyingPrice?: number | null;
    squeezeScore?: number | null;
    squeezeRisk?: string | null;
    /** Percentage units: 60 means 60%, including IV above 100%. */
    atmIv?: number | null;
    gammaConcentration?: number | null;
    gammaConcentrationLabel?: string | null;
    /** Structure flip judgement (optionLevelGate levelsAt): ALL_LONG / ALL_SHORT = no crossing within ±15% —
     *  the flip is beyond the chain band. That is information (maximum distance on that side), not a missing input. */
    gammaFlipType?: string | null;
}
type Regime = 'CALM' | 'COILING' | 'LOADED' | 'ERUPTING';

/** Minimum measured inputs (of 6) for a score. Fewer → no score («—»). Unmeasured inputs earn no points. */
export const REGIME_MIN_INPUTS = 4;
const REGIME_DEFINITION = { id: 'volatility_regime/v1', kind: 'score' as const, unit: 'score_0_100',
    basis: 'weekly_chain_structure', period: 'same_structure_edition', denominator: '100_score_points' };

/** Shared API, web, app and AI calculation.
 * A flip beyond the ±15% chain band (gammaFlipType ALL_LONG/ALL_SHORT) is a measured state: maximum distance on
 * that side → no proximity points, and it counts as an observed input. A truly missing flip earns no proximity
 * points either — never «zero distance» (main's old formula gave a missing flip the full +15 «at the flip»).
 * Score when at least REGIME_MIN_INPUTS of the 6 inputs are measured; otherwise missing. */
export function computeVolatilityRegime(input: RegimeInputs) {
    const netGex = finite(input.netGex) ? input.netGex : null;
    const flip = positive(input.gammaFlipLevel) ? input.gammaFlipLevel : null;
    const price = positive(input.underlyingPrice) ? input.underlyingPrice : null;
    const sq = percent(input.squeezeScore) ? input.squeezeScore : null;
    const iv = positive(input.atmIv) && input.atmIv < 1000 ? input.atmIv : null;
    const concentration = percent(input.gammaConcentration) ? input.gammaConcentration : null;
    const distance = flipDistance({ priceUsd: price, flipLevelUsd: flip }).value;
    const flipOutOfRange: 'ABOVE' | 'BELOW' | null = flip === null && (input.gammaFlipType === 'ALL_LONG' || input.gammaFlipType === 'ALL_SHORT')
        ? (input.gammaFlipType === 'ALL_LONG' ? 'ABOVE' : 'BELOW') : null;
    const valid = { netGex: netGex !== null, gammaFlipLevel: flip !== null || flipOutOfRange !== null, underlyingPrice: price !== null,
        squeezeScore: sq !== null, atmIv: iv !== null, gammaConcentration: concentration !== null };
    const names = Object.keys(valid) as (keyof typeof valid)[];
    const missing = names.filter(k => !valid[k]);
    const available = names.length - missing.length;
    let rawScore: number | null = null;
    if (available >= REGIME_MIN_INPUTS) {
        let score = netGex !== null && netGex < 0 ? Math.max(0, Math.min(30, Math.log10(Math.max(1, Math.abs(netGex) / 1e6)) * 10)) : 0;
        score += sq !== null ? sq / 4 : 0;
        score += iv === null ? 0 : iv > 50 ? 20 : iv > 35 ? 12 : iv > 25 ? 6 : 0;
        if (distance !== null) {
            const dist = Math.abs(distance);
            score += dist < 1 ? 15 : dist < 3 ? 10 : dist < 5 ? 5 : 0;
        }   // beyond the band (out of range) or unmeasured: 0 proximity points
        score += concentration === null ? 0 : concentration >= 70 ? 10 : concentration >= 50 ? 6 : concentration >= 30 ? 3 : 0;
        rawScore = Math.min(100, score);
    }
    const score = rawScore === null ? null : Math.round(rawScore);
    const scoreMetric: Metric<number> = { ...REGIME_DEFINITION, value: score, status: score === null ? 'missing' : 'available',
        coverage: { available, required: names.length, ratio: available / names.length, minimum: REGIME_MIN_INPUTS, missing },
        inputs: { netGex, gammaFlipLevel: flip, gammaFlipOutOfRange: flipOutOfRange, underlyingPrice: price, squeezeScore: sq, atmIv: iv, gammaConcentration: concentration },
        reason: score === null ? 'insufficient_coverage' : null, proxy: null };
    // 상태어는 «표시하는 점수»로 가른다 — 원점수 49.6 이 «50 /100 COILING» 으로 나가던 경계 불일치(10/20 운영 TSLA) 제거.
    const regime: Regime | null = score === null ? null : score >= 75 ? 'ERUPTING' : score >= 50 ? 'LOADED' : score >= 25 ? 'COILING' : 'CALM';
    return {
        regime, regimeScore: score, gex: netGex === null ? null : Math.round(netGex),
        gexLabel: netGex === null ? null : gammaLabel(netGex),
        iv, flipDistance: distance === null ? null : Math.round(distance * 10) / 10,
        flipLevel: flip, flipOutOfRange,
        isAboveFlip: distance !== null ? distance > 0 : flipOutOfRange !== null ? flipOutOfRange === 'ABOVE' : null,
        squeezeScore: sq === null ? null : Math.round(sq), squeezeRisk: squeezeRiskOf(sq),
        gammaConcentration: concentration, gammaConcentrationLabel: concentration === null ? null : input.gammaConcentrationLabel ?? null,
        underlyingPrice: price, metric: scoreMetric,
        units: { gex: 'USD_gamma', iv: 'percent', flipDistance: 'percent_of_spot_price', flipLevel: 'USD_per_share',
            underlyingPrice: 'USD_per_share', gammaConcentration: 'percent_of_weekly_open_interest', squeezeScore: 'score_0_100' },
    };
}
export type VolatilityRegimeResult = ReturnType<typeof computeVolatilityRegime>;

/** Resolve Command's legacy field names before using the same pure calculation.
 * Structure inputs (including explicit null) own the current edition. Only IV has
 * an explicit recovery path: atmIv is percent, legacy atmIV is decimal, iv is percent.
 * Never score a live display price against another edition's cached structure.
 *
 * Volatility card precedence (newest first): the card's own fields — later exit overlays
 * (latest structure:v3 option metrics, structure levels) rewrite these, including explicit
 * null for a missing measurement — then the cached `metric.inputs` of the last calculation.
 * Cached inputs are used only when the card field is absent, or when the card field is the
 * same observation rounded for display (gex/squeezeScore), so a stale cached input can never
 * replace a newer overlay value or revive a value the newer edition reports missing.
 */
/** Card fields the calculation itself rounds for display (gex, squeezeScore). */
const ROUNDED_FOR_DISPLAY = new Set(['netGex', 'squeezeScore']);
export function computeUnifiedVolatilityRegime(data: { structure?: any; volatility?: any } | null | undefined) {
    // A failed/pending section is not an observation (shared rule 1): its 0/LOW placeholders never score.
    const s = isFailedSection(data?.structure) ? {} : data?.structure ?? {};
    const v = isFailedSection(data?.volatility) ? {} : data?.volatility ?? {};
    const inputs = v.metric?.inputs ?? {};
    const source = (key: string, legacy: string = key) => {
        if (s[key] !== undefined) return s[key];
        const card = v[legacy];
        const cached = inputs[key];
        if (card === undefined) return cached;
        if (finite(card) && finite(cached) && (cached === card || (ROUNDED_FOR_DISPLAY.has(key) && Math.round(cached) === card))) return cached;
        return card;
    };
    const validIv = (iv: unknown): iv is number => positive(iv) && iv < 1000;
    const decimalIv = positive(s.atmIV) ? s.atmIV * 100 : null;
    const iv = validIv(s.atmIv) ? s.atmIv : validIv(decimalIv) ? decimalIv : v.iv;
    return computeVolatilityRegime({
        netGex: source('netGex', 'gex'), gammaFlipLevel: source('gammaFlipLevel', 'flipLevel'),
        underlyingPrice: source('underlyingPrice'), squeezeScore: source('squeezeScore'), atmIv: iv,
        gammaConcentration: source('gammaConcentration'), gammaConcentrationLabel: source('gammaConcentrationLabel'),
        // 관문 10200735 ②: a computed card (structure absent) keeps its «beyond the band» judgement via flipOutOfRange.
        gammaFlipType: s.gammaFlipType !== undefined ? s.gammaFlipType : v.gammaFlipType !== undefined ? v.gammaFlipType
            : flipTypeOfOutOfRange(v.flipOutOfRange ?? inputs.gammaFlipOutOfRange),
    });
}

function flipTypeOfOutOfRange(side: unknown): 'ALL_LONG' | 'ALL_SHORT' | undefined {
    return side === 'ABOVE' ? 'ALL_LONG' : side === 'BELOW' ? 'ALL_SHORT' : undefined;
}
