/** v3 retains the strike-cumulative flip. Only the signed net exposure defines regime. */
export const GAMMA_MODEL_VERSION = 3;
export const GAMMA_SIGN = 'CALL_POS_PUT_NEG';
export type GammaRegime = 'long' | 'short' | 'unknown';
export type FlipDirection = 'NEG_TO_POS' | 'POS_TO_NEG' | null;

export function gammaRegimeFromNet(netGex: unknown): GammaRegime {
    if (typeof netGex !== 'number' || !Number.isFinite(netGex) || netGex === 0) return 'unknown';
    return netGex > 0 ? 'long' : 'short';
}

export function gammaLabel(netGex: unknown) {
    const regime = gammaRegimeFromNet(netGex);
    return regime === 'long' ? 'LONG' : regime === 'short' ? 'SHORT' : 'UNKNOWN';
}

export function gammaStateFromNet(netGex: unknown) {
    const label = gammaLabel(netGex);
    return label === 'UNKNOWN' ? label : `${label}_GAMMA`;
}

export function noCrossType(netGex: unknown) {
    const regime = gammaRegimeFromNet(netGex);
    return regime === 'long' ? 'ALL_LONG' : regime === 'short' ? 'ALL_SHORT' : 'NO_DATA';
}

export function gammaFacts(net: unknown, flip: unknown, direction?: unknown) {
    const netGex = typeof net === 'number' && Number.isFinite(net) ? net : null;
    const gammaFlipLevel = typeof flip === 'number' && Number.isFinite(flip) && flip > 0 ? flip : null;
    const flipDirection: FlipDirection = gammaFlipLevel && (direction === 'NEG_TO_POS' || direction === 'POS_TO_NEG') ? direction : null;
    return { netGex, gammaRegime: gammaRegimeFromNet(netGex), gammaFlipLevel, flipDirection, modelVersion: GAMMA_MODEL_VERSION };
}

export const gammaPromptRule = 'Use gammaRegime exactly as supplied. Unknown has no direction. Price versus gammaFlipLevel describes location only. Never infer gamma regime from price or flipDirection.';

export function signedGamma(type: string, gamma: number, oi: number) {
    return gamma * oi * 100 * (type === 'call' ? 1 : -1);
}

/** Direction comes from net exposure. Proximity uses the unsigned, unrounded distance. */
export function gammaPinning(netGex: unknown, distancePct: number | null) {
    const kind = gammaRegimeFromNet(netGex);
    const d = distancePct == null ? null : Math.abs(distancePct);
    if (kind === 'unknown') return { regime: 'LOADING', weight: 0 } as const;
    if (kind === 'long') {
        if (d !== null && d <= 2) return { regime: 'TRANSITION', weight: 0.5 } as const;
        return { regime: 'STABLE', weight: d !== null && d > 5 ? 1.2 : 1 } as const;
    }
    if (d !== null && d < 2) return { regime: 'FLIP_ZONE', weight: 0.3 } as const;
    return { regime: 'EXPLOSIVE', weight: d == null ? 0.3 : 0.2 } as const;
}
