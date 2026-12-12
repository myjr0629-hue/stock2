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

// The old EC2 worker also copies the web response verbatim. Respect its marker
// even in the unversioned namespace. Rounded indices are not dollar exposures.
export function normalizeGuardianSnapshot(snapshot: any) {
    const g = snapshot?.gammaShield;
    if (!g || g.modelVersion === GAMMA_MODEL_VERSION || snapshot.modelVersion === GAMMA_MODEL_VERSION) return snapshot;
    const invert = (n: number) => Number.isFinite(n) ? -n || 0 : null;
    const spyGex = invert(g.spyGex), qqqGex = invert(g.qqqGex);
    const netGex = invert(g.netGex) ?? totalNetGex([spyGex, qqqGex]);
    const gexIndex = netGex == null ? null : normalizeGexToIndex(netGex);
    const gexLevel = getGexLevel(netGex ?? 0);
    const spySqueezeScore = rescoreGamma(g.spySqueezeScore, spyGex);
    const qqqSqueezeScore = rescoreGamma(g.qqqSqueezeScore, qqqGex);
    const squeezeRisk = spySqueezeScore == null || qqqSqueezeScore == null
        ? null : Math.round(spySqueezeScore * 0.6 + qqqSqueezeScore * 0.4);
    const gammaShield = {
        ...g, spySqueezeScore, qqqSqueezeScore, squeezeRisk, squeezeLevel: squeezeRiskOf(squeezeRisk),
        modelVersion: GAMMA_MODEL_VERSION, netGex, spyGex, qqqGex, gexIndex, gexLevel,
        gexLabel: gexIndex == null ? '—' : getGexLabel(gexIndex, gexLevel),
        spyGexIndex: spyGex == null ? null : normalizeEtfGex(spyGex, 'SPY'),
        qqqGexIndex: qqqGex == null ? null : normalizeEtfGex(qqqGex, 'QQQ'),
        prevGexIndex: null, gexChange: null, flipDirection: null,
    };
    const rlsi = snapshot.rlsi;
    return { ...snapshot, gammaShield,
        rlsi: rlsi?.components ? { ...rlsi, components: { ...rlsi.components, gexIndex, gexLevel, squeezeRisk } } : rlsi,
        verdict: snapshot.verdict ? { ...snapshot.verdict, gammaInsight: '—' } : snapshot.verdict,
    };
}
