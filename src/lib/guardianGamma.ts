import { gammaRegimeFromNet, rescoreGamma, squeezeRiskOf, totalNetGex, GAMMA_MODEL_VERSION } from './gammaModel';

// === GEX Index Normalization ===
// Converts raw net GEX (in dollar-gamma) to -100~+100 scale
// Typical SPY GEX ranges: -5B (extreme short) to +10B (extreme long)
export function normalizeGexToIndex(rawGex: number): number {
    // Historical reference ranges for SPY+QQQ combined
    const EXTREME_SHORT = -3_000_000_000; // -3B = extreme short gamma
    const EXTREME_LONG = 6_000_000_000;   // +6B = extreme long gamma

    if (rawGex >= 0) {
        return Math.min(100, Math.round((rawGex / EXTREME_LONG) * 100));
    } else {
        return Math.max(-100, Math.round((rawGex / EXTREME_SHORT) * -100));
    }
}

// Normalize individual ETF GEX separately (different baselines)
export function normalizeEtfGex(rawGex: number, etf: 'SPY' | 'QQQ'): number {
    const extremes = etf === 'SPY'
        ? { long: 4_000_000_000, short: -2_000_000_000 }
        : { long: 2_000_000_000, short: -1_000_000_000 };

    if (rawGex >= 0) {
        return Math.min(100, Math.round((rawGex / extremes.long) * 100));
    } else {
        return Math.max(-100, Math.round((rawGex / extremes.short) * -100));
    }
}

export function getGexLevel(netGex: number): 'LONG_GAMMA' | 'NEUTRAL' | 'SHORT_GAMMA' {
    const regime = gammaRegimeFromNet(netGex);
    return regime === 'long' ? 'LONG_GAMMA' : regime === 'short' ? 'SHORT_GAMMA' : 'NEUTRAL';
}

export function getGexLabel(index: number, level: string): string {
    if (level === 'LONG_GAMMA') {
        if (index >= 70) return 'MAXIMUM CUSHION';
        if (index >= 40) return 'STABLE';
        return 'MILD SUPPORT';
    }
    if (level === 'SHORT_GAMMA') {
        if (index <= -70) return 'EXTREME DANGER';
        if (index <= -40) return 'VOLATILE';
        return 'CAUTION';
    }
    return 'NEUTRAL ZONE';
}

export const GAMMA_WEIGHT = 0.15;

// === [V2.0] Gamma Structure Score ===
export function calculateGammaScore(gamma: {
    confidence: string; netGex?: number | null; gexIndex: number; gexLevel: string;
    squeezeRisk: number | null; gexChange: number | null;
} | null): {
    score: number; gexIndex: number; gexLevel: string; squeezeRisk: number | null;
} {
    if (!gamma || gamma.confidence === 'LOW') {
        return { score: 50, gexIndex: 0, gexLevel: 'NEUTRAL', squeezeRisk: null };
    }

    let score = 50; // neutral baseline

    // GEX contribution: -100~+100 → -25~+25 points
    score += gamma.gexIndex * 0.25;

    // Squeeze Risk bonus (high squeeze = short covering pressure = potential rally)
    if (gamma.squeezeRisk != null && gamma.squeezeRisk > 60) {
        score += (gamma.squeezeRisk - 60) * 0.15; // max +6
    }

    // Only signed exposure indicates a short-gamma environment.
    if (gammaRegimeFromNet(gamma.netGex) === 'short') score -= 10;

    // GEX trend: if getting worse rapidly
    if (gamma.gexChange !== null && gamma.gexChange < -15) {
        score -= 5; // Rapid deterioration penalty
    }

    return {
        score: Math.max(0, Math.min(100, Math.round(score))),
        gexIndex: gamma.gexIndex,
        gexLevel: gamma.gexLevel,
        squeezeRisk: gamma.squeezeRisk
    };
}

// LIVE/CACHE describes transport only. Neither an ETF's sign nor its score proves provenance.
function legacyEtf(g: any, etf: 'spy' | 'qqq') {
    const source = g[etf + 'GexSource'] ?? g[etf + 'Source'];
    const value = g[etf + 'Gex'], score = g[etf + 'SqueezeScore'];
    if (Number.isFinite(value)) {
        switch (typeof source === 'string' ? source.toLowerCase() : source) {
            case 'structure': case 'structureservice': case 'structure:v2':
                return { gex: -value || 0, score: rescoreGamma(score, -value) };
            case 'harvest': case 'harvest_lambda':
                return { gex: value, score: Number.isFinite(score) ? score : null };
        }
    }
    return { gex: null, score: null };
}

// The old EC2 worker also copies the web response verbatim. Respect its marker
// even in the unversioned namespace. Rounded indices are not dollar exposures.
export function normalizeGuardianSnapshot(snapshot: any) {
    const g = snapshot?.gammaShield;
    if (!g || g.modelVersion === GAMMA_MODEL_VERSION || snapshot.modelVersion === GAMMA_MODEL_VERSION) return snapshot;
    const { gex: spyGex, score: spySqueezeScore } = legacyEtf(g, 'spy');
    const { gex: qqqGex, score: qqqSqueezeScore } = legacyEtf(g, 'qqq');
    const netGex = totalNetGex([spyGex, qqqGex]);
    const gexIndex = netGex == null ? null : normalizeGexToIndex(netGex);
    const gexLevel = getGexLevel(netGex ?? 0);
    const squeezeRisk = spySqueezeScore == null || qqqSqueezeScore == null
        ? null : Math.round(spySqueezeScore * 0.6 + qqqSqueezeScore * 0.4);
    const gammaShield = {
        ...g, spySqueezeScore, qqqSqueezeScore, squeezeRisk, squeezeLevel: squeezeRiskOf(squeezeRisk),
        modelVersion: GAMMA_MODEL_VERSION, netGex, spyGex, qqqGex, gexIndex, gexLevel,
        gexLabel: gexIndex == null ? '—' : getGexLabel(gexIndex, gexLevel),
        spyGexIndex: spyGex == null ? null : normalizeEtfGex(spyGex, 'SPY'),
        qqqGexIndex: qqqGex == null ? null : normalizeEtfGex(qqqGex, 'QQQ'),
        confidence: netGex == null ? 'LOW' : spyGex == null || qqqGex == null ? 'MEDIUM' : 'HIGH',
        prevGexIndex: null, gexChange: null, flipDirection: null,
    };
    let rlsi = snapshot.rlsi;
    const c = rlsi?.components;
    if (c) {
        const gammaScore = calculateGammaScore(gammaShield).score;
        const gammaAdjustment = Math.round((gammaScore - 50) * GAMMA_WEIGHT);
        // Replace only the old weighted contribution. Preserve the historical Z adjustment.
        const delta = (gammaScore - c.gammaScore) * GAMMA_WEIGHT * (c.vixMultiplier ?? 1);
        const score = rlsi.available !== false && Number.isFinite(rlsi.score) && Number.isFinite(delta)
            ? Number(Math.max(0, Math.min(100, rlsi.score + delta)).toFixed(1)) : rlsi.score;
        const level = score == null ? rlsi.level : score >= 71 ? 'OPTIMAL' : score <= 30 ? 'DANGER' : 'NEUTRAL';
        rlsi = { ...rlsi, score, level, gammaAdjustment, components: { ...c, gexIndex, gexLevel, squeezeRisk, gammaScore } };
    }
    return { ...snapshot, gammaShield,
        rlsi,
        verdict: snapshot.verdict ? { ...snapshot.verdict, gammaInsight: '—' } : snapshot.verdict,
    };
}
