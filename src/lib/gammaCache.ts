import { normalizeGuardianSnapshot } from './guardianGamma';
import { GAMMA_MODEL_VERSION, GAMMA_SIGN, gammaStateFromNet, isGammaSqueezeAt, noCrossType, rescoreGamma, squeezeRiskOf } from './gammaModel';
import { conformStructure, flipDirectionOf, gammaCrossings, levelsAt, profileOf } from './optionLevelGate';

// The original Redis namespaces were not all numbered v2.
const structures = [
    ['structure:v3:', 'structure:v2:'],
    ['structure:part:v3:', 'structure:part:v2:'],
    ['structure:exp:v3:', 'structure:v1:'],
    ['structure:lastgood:v3:', 'structure:lastgood:'],
    ['session:levels:v3:', 'session:levels:'],
] as const;

export function oldStructureKey(key: string) {
    const pair = structures.find(([prefix]) => key.startsWith(prefix));
    return pair ? pair[1] + key.slice(pair[0].length) : null;
}

const reverse = (v: any) => Number.isFinite(v) ? -v || 0 : null;
const reverseDirection = (d: unknown) => d === 'POS_TO_NEG' ? 'NEG_TO_POS' : d === 'NEG_TO_POS' ? 'POS_TO_NEG' : null;

function missingGamma(row: any, unmarkedShard = false) {
    const stats = row.debug ?? row;
    const count = stats.contractsUsedForGex ?? stats.totalContracts;
    const cum = row.structure?.gexCum ?? row.gexCum;
    // A compact row from the original writer may contain only the placeholder 0 and no diagnostics.
    if (unmarkedShard && row.gex === 0 && !cum && !stats.gammaCoverage && stats.gammaMissing !== 0) return true;
    return stats.gammaCoverage === 0 || stats.gammaMissing === true
        || (stats.gammaMissing > 0 && (count == null || stats.gammaMissing >= count))
        || (Array.isArray(cum) && !cum.some(Number.isFinite));
}

// Old editions stored PCR rounded to two decimals, but retained the OI distribution.
function originalPcr(data: any) {
    const { callsOI, putsOI } = data.structure ?? {};
    if (!Array.isArray(callsOI) || !Array.isArray(putsOI) || !callsOI.length || callsOI.length !== putsOI.length) return data.pcr;
    const sum = (values: number[]) => values.reduce((n, v) => n + (v ?? 0), 0);
    const calls = sum(callsOI);
    return calls > 0 ? sum(putsOI) / calls : null;
}

function convertData(data: any, toV3: boolean) {
    const missing = toV3 && missingGamma(data);
    const net = missing ? null : reverse(data.netGex);
    const pcr = toV3 ? originalPcr(data) : data.pcr;
    const score = rescoreGamma(data.squeezeScore, net);
    const d = {
        ...data, pcr, netGex: net, gammaRegime: gammaStateFromNet(net),
        modelVersion: toV3 ? GAMMA_MODEL_VERSION : 2, signConvention: toV3 ? GAMMA_SIGN : 'CALL_NEG_PUT_POS',
        squeezeScore: score, squeezeRisk: squeezeRiskOf(score),
        isGammaSqueeze: isGammaSqueezeAt(toV3 ? net : reverse(net), data.underlyingPrice, data.levels?.callWall, pcr),
        flipDirection: reverseDirection(data.flipDirection),
    };
    if (Array.isArray(data.structure?.gexCum)) {
        d.structure = { ...data.structure, gexCum: data.structure.gexCum.map(missing ? () => null : reverse) };
    }
    const profile = profileOf(d);
    if (data.debug) {
        d.debug = { ...data.debug, rawGexSum: missing ? null : reverse(data.debug.rawGexSum),
            gexFormula: toV3 ? 'sum(call gamma*oi*mult) - sum(put gamma*oi*mult)' : 'sum(put gamma*oi*mult) - sum(call gamma*oi*mult)' };
        if (profile?.gexCum) d.debug.gammaFlipCrossings = gammaCrossings(profile).map(x => x.strike);
    }
    if (missing) return { ...d, gammaFlipLevel: null, gammaFlipType: 'NO_DATA', flipDirection: null };
    if (d.gammaFlipType === 'ALL_LONG' || d.gammaFlipType === 'ALL_SHORT') d.gammaFlipType = noCrossType(net);
    if (profile?.gexCum) d.flipDirection = flipDirectionOf(profile, d.gammaFlipLevel);
    return conformStructure(d);
}

/** Copy the complete edition, retaining OI, time, expiry and session metadata. */
export function convertStructureEdition(value: any, toV3: boolean): any {
    if (!value || typeof value !== 'object') return null;
    if (value.kind === 'levels' && value.value) return { ...value, value: convertStructureEdition(value.value, toV3) };
    if (Array.isArray(value.rows)) {
        return { ...value, modelVersion: toV3 ? GAMMA_MODEL_VERSION : 2, rows: value.rows.map((r: any) => {
            if (!r) return r;
            const st = r.structure ?? r;
            const missing = toV3 && missingGamma(r, value.modelVersion == null);
            const gex = missing ? null : reverse(r.gex);
            const row = { ...r, gex, sq: rescoreGamma(r.sq, gex), flipDirection: reverseDirection(r.flipDirection) };
            if (!toV3) return row;
            // Compact legacy shards often lack a profile. A stored fl alone cannot prove a crossing.
            const { strikes, gexCum } = st;
            const profile = !missing && Array.isArray(strikes) && Array.isArray(gexCum) && strikes.length === gexCum.length
                ? { ...st, gexCum: gexCum.map(reverse), netGex: gex } : null;
            const fl = levelsAt(profile, r.px).gammaFlipLevel;
            if ('fl' in r || profile) row.fl = fl;
            row.flipDirection = flipDirectionOf(profile, fl);
            if (profile && r.structure) row.structure = { ...st, gexCum: profile.gexCum };
            else if (profile) row.gexCum = profile.gexCum;
            return row;
        }) };
    }
    return value.data ? { ...value, data: convertData(value.data, toV3) } : null;
}

/** Only misses generate a second batch. Preserve unrelated keys and duplicates in order. */
export function previousGammaKey(key: string) {
    return /^guardian:snapshot:v3:(?:lastgood:)?(?:ko|ja|en)$/.test(key)
        ? key.replace('snapshot:v3:', 'snapshot:') : oldStructureKey(key);
}

export function fromPreviousKey(key: string, value: any) {
    return key.startsWith('guardian:') ? normalizeGuardianSnapshot(value) : convertStructureEdition(value, true);
}

export async function readGammaEditions<T>(keys: string[], read: (keys: string[]) => Promise<(T | null)[]>) {
    const current = await read(keys);
    const misses: { index: number; key: string }[] = [];
    keys.forEach((k, index) => {
        if (current[index] != null) return;
        const key = previousGammaKey(k);
        if (key) misses.push({ index, key });
    });
    if (misses.length) {
        const old = await read(misses.map(m => m.key));
        misses.forEach(({ index }, i) => { current[index] = fromPreviousKey(keys[index], old[i]); });
    }
    return current;
}
