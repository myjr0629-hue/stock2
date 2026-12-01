import { upstashStore, type LlmStore } from './llmStore';

/** Read at fallback time. A missing key, read failure or malformed value keeps AWS off. */
export async function bedrockFallbackAllowed(store: Pick<LlmStore, 'get'> = upstashStore): Promise<boolean> {
    try {
        return (await store.get('bedrock:off')) === '0';
    } catch {
        return false;
    }
}

/** Cheap eligibility check for routes that can serve a cached response without generating. */
export function hasModelCredentials(): boolean {
    return Boolean(process.env.ANTHROPIC_API_KEY_CREDITS || process.env.OPENAI_API_KEY || process.env.AWS_ACCESS_KEY_ID);
}
