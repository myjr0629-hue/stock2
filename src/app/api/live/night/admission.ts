import { randomInt, randomUUID } from 'node:crypto';
import { mgetFromCacheStrict, setInCache } from '@/services/redisClient';

const minute = 60_000;
const permits = 60;

// One-use Lamport splitter over ordinary shared registers. A late contender
// can overwrite the candidate, but must then observe the closed gate. Only a
// contender that passed the open gate AND still owns the candidate can win.
// Keys are scoped to a minute and live past its end, including TTL jitter.
async function claim(key: string, until: number): Promise<boolean> {
    const id = randomUUID();
    if (!await setInCache(key + ':candidate', id, 150)) throw Error('night claim unavailable');
    const [closed] = await mgetFromCacheStrict<number>([key]);
    if (closed !== null) return false;
    if (!await setInCache(key, until, 150)) throw Error('night gate unavailable');
    const [owner, gate] = await mgetFromCacheStrict<string | number>([key + ':candidate', key]);
    if (owner == null || gate == null) throw Error('night claim unreadable');
    return owner === id;
}

export async function admit(key: string, end: number): Promise<'busy' | 'limited' | number> {
    const now = Date.now();
    const bucket = Math.floor(now / minute);
    const deadline = Math.min(end, (bucket + 1) * minute);
    const lease = key + ':lock:';
    const [previous, current] = await mgetFromCacheStrict<number>([lease + (bucket - 1), lease + bucket]);
    if ((previous != null && previous > now) || current != null || !await claim(lease + bucket, now + minute)) return 'busy';

    // One admission per ticket, even when different instances start together.
    // The actual send must occur before the bucket ends. Any sliding 60s
    // interval intersects at most two buckets, each with at most 60 tickets.
    const tickets = Array.from({ length: permits }, (_, i) => 'app:night:budget:v3:' + bucket + ':' + i);
    let candidates = tickets;
    while (candidates.length && Date.now() < deadline) {
        const used = await mgetFromCacheStrict<number>(candidates);
        const free = candidates.filter((_, i) => used[i] == null);
        if (!free.length) break;
        const ticket = free.splice(randomInt(free.length), 1)[0];
        if (await claim(ticket, deadline)) return deadline;
        candidates = free;
    }
    return 'limited';
}

// Keep in-flight sends charged, then retain their charge for another 60s.
// A queued vendor call cannot shift a burst into the next rolling window.
const local = new Map<symbol, number>();
export function localPermit(): (() => void) | undefined {
    const now = Date.now();
    for (const [id, until] of local) if (until <= now) local.delete(id);
    if (local.size >= 30) return;
    const id = Symbol();
    local.set(id, Infinity);
    return () => { local.set(id, Date.now() + minute); };
}
