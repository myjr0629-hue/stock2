import { gammaCacheBasis } from '../gammaModel';
import * as numbers from './guardianNumbers';

// Keep cache provenance separate from the shared numeric token dictionary.
export type GNums = numbers.GNums & Partial<ReturnType<typeof gammaCacheBasis>>;
type Extra = Parameters<typeof numbers.guardianNumsFromMarket>[2] & { netGex?: unknown; modelVersion?: number };

function withGamma(nums: numbers.GNums, shield: Extra | undefined): GNums {
    return shield && 'netGex' in shield ? { ...nums, ...gammaCacheBasis(shield) } : nums;
}

export function guardianNumsFromMarket(m: any, score: unknown, extra?: Extra) {
    return withGamma(numbers.guardianNumsFromMarket(m, score, extra), extra);
}

export function guardianNumsFromContext(ctx: any) {
    return withGamma(numbers.guardianNumsFromContext(ctx), ctx?.gammaShield);
}

export function guardianNumsFromAiContext(ctx: any) {
    return withGamma(numbers.guardianNumsFromAiContext(ctx), ctx);
}
