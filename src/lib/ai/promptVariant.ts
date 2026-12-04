import { getFromCache } from '@/services/redisClient';

export type PromptVariant = 'a' | 'b';

export async function readPromptVariant(key: 'tp:prompt:b' | 'tactical:prompt:b' | 'close:gamma:b' | 'news:pulse:b'): Promise<PromptVariant> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const value = await Promise.race([
            getFromCache<unknown>(key),
            new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 500); }),
        ]);
        return value ? 'b' : 'a';
    } catch {
        return 'a';
    } finally {
        clearTimeout(timer);
    }
}
