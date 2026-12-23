import { createHash, randomUUID } from 'node:crypto';

export const inputDigest = (...parts: unknown[]) =>
    createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Share only work still in progress. Failure must not suppress the next request.
export function singleFlight<T>() {
    const pending = new Map<string, Promise<T>>();
    return (key: string, generate: () => Promise<T>): Promise<T> => {
        const current = pending.get(key);
        if (current) return current;
        const job = generate().finally(() => pending.delete(key));
        pending.set(key, job);
        return job;
    };
}

type LeaseStore = {
    set(key: string, value: string, opts: { nx: true; ex: number }): Promise<unknown>;
    get(key: string): Promise<unknown>;
    eval(script: string, keys: string[], args: string[]): Promise<unknown>;
};

// Wait only for an active owner. Only the owner may release its lease. Missing,
// invalid or late publication falls through to normal generation, even on a cold miss.
export async function sharePublication<T>(store: LeaseStore | null, key: string,
    read: () => Promise<T | null>, generate: () => Promise<T>, pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): Promise<T> {
    if (!store || typeof store.eval !== 'function') return generate();
    const owner = randomUUID();
    let acquired: unknown;
    try { acquired = await store.set(key, owner, { nx: true, ex: 55 }); }
    catch { return generate(); }
    if (acquired === null) {
        try {
            const start = Date.now();
            for (let i = 0; i < 19 && Date.now() - start < 19_000; i++) {
                await pause(1000);
                if (!await store.get(key)) break;
            }
            const published = await read();
            if (published) return published;
        } catch { /* unavailable store */ }
        return generate();
    }
    try { return await generate(); }
    finally {
        if (acquired === 'OK') {
            try { await store.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end", [key], [owner]); }
            catch { /* expires automatically */ }
        }
    }
}
