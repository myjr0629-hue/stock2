/** Production adapters. Publication reads and writes use the same authoritative store. */
import { getAuthoritativeCache, getFromCache, setAuthoritativeCache } from '../../services/redisClient';
import { getDarkPoolBatchChecked } from '../../services/darkPool';
import { readImpliedMoveRows } from '../../services/impliedMoveService';
import { collectCompanies, SourceCache } from './sources';
import { makeSnapshot, publishSnapshot, readSnapshot, HEAD_KEY, Head } from './pipeline';
import { readBadges } from './badges';
import { publicationStore } from './store';

export const readonlyCache = { read: publicationStore.read };
/** Raw-source cache for same-day retries only. An outage there must not cancel the weekly run — the sources are
 * downloaded again. After a few failed reads the rest of the run skips the cache instead of waiting on it. */
export function sourceCache(limit = 3) {
    let failed = 0;
    const cache: SourceCache = {
        read: async <T>(key: string) => {
            if (failed >= limit) return null;
            const r = await getAuthoritativeCache<T>(key);
            if (!r.ok) failed++;
            return r.ok ? r.value : null;
        },
        write: async (key, value, ttl) => failed < limit && setAuthoritativeCache(key, value, ttl),
    };
    return { cache, failures: () => failed };
}
/** Last run's outcome (published or not, and why). Logs expire within a day; the cause of a weekly miss must not. */
export const LAST_RUN_KEY = 'guru:lens:v1:last-run';
export async function recordRun(at: Date, result: Record<string, unknown>) {
    const summary = { at: at.toISOString(), ...result };
    console[result.published ? 'log' : 'error'](`[guru-lens] ${JSON.stringify(summary)}`);
    await setAuthoritativeCache(LAST_RUN_KEY, summary, 60 * 86400).catch(() => false);
}
export async function runGuruLens(now = new Date()) {
    const head = await publicationStore.read<Head>(HEAD_KEY);
    const previous = await readSnapshot(publicationStore, head);
    if (head && !previous) return { published: false, reason: 'previous_snapshot_unreadable' };
    const source = sourceCache();
    const { companies, calls, failures, rewind } = await collectCompanies(source.cache, now);
    const next = makeSnapshot(companies, calls, now);
    const result = await publishSnapshot(publicationStore, next, companies, previous, head, undefined, rewind);
    return {
        ...result,
        date: next.date,
        calls,
        failures,
        ...(source.failures() ? { sourceCacheFailures: source.failures() } : {}),
    };
}
export async function currentBadges(tickers: string[]) {
    return readBadges(tickers, {
        read: getFromCache,
        darkPool: async (ts) => {
            const r = await getDarkPoolBatchChecked(ts);
            return r.ok ? r.map : {};
        },
        implied: readImpliedMoveRows,
    });
}
