import { createHash } from 'node:crypto';
import { claimAiRegenSlot, getFromCache, setInCache } from './redisClient';
import { isCompanyTitle, type MoveArticle } from '@/lib/ai/watchlistMove';
import { googleNewsSearchUrl, newsNamesFor } from '@/lib/news/company';
import { fetchRssPool } from '@/lib/news/rss';

export const MOVE_SWITCH = 'wl-ai:move-shadow:v2';
export const moveNewsKey = (ticker: string) => 'wl-ai:move-news:v1:' + ticker;
export const moveEnabled = (v: unknown) => v === '1' || v === 1;

type StoredArticle = MoveArticle & { fetchedAt?: number };
export const articleRef = (url: string) => createHash('sha256').update(url).digest('hex').slice(0, 24);

// A corrected publication time replaces the old one even after the bell.
// fetchedAt is independent of publication time. Old v1 arrays can be read as-is.
export function mergeMoveNews(old: StoredArticle[], incoming: StoredArticle[], now: number) {
    const byRef = new Map<string, StoredArticle>();
    for (const item of [...old, ...incoming]) {
        if (item?.ref) byRef.set(item.ref, item);
    }
    return [...byRef.values()].filter(a => Date.parse(a.publishedAt) >= now - 5 * 86400_000)
        .sort((a,b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 160);
}

export async function retainMoveNews(ticker: string, pool: { title: string; source: string; ms: number; url: string; host?: string }[]) {
    if (!pool.length || !moveEnabled(await getFromCache(MOVE_SWITCH))) return;
    const key = moveNewsKey(ticker);
    const old = await getFromCache<StoredArticle[]>(key);
    const fetchedAt = Date.now();
    const fresh = pool.filter(a => a.url && a.source).map(a => ({
        ref: articleRef(a.url), title: a.title, source: a.source, host: a.host,
        publishedAt: new Date(a.ms).toISOString(), via: 'ticker' as const, fetchedAt,
    }));
    await setInCache(key, mergeMoveNews(Array.isArray(old) ? old : [], fresh, fetchedAt), 5 * 86400);
}

// Only called by the enabled background worker. A distributed per-symbol
// cooldown and at most two simultaneous feeds per process, including overlaps
// between cron and after(). Never invoke the paid/translated ticker-news route.
let active = 0;
export async function refreshMoveNews(ticker: string, old: StoredArticle[], at: number, fetchPool = fetchRssPool) {
    if (old.some(a => a?.fetchedAt && a.fetchedAt <= at && at - a.fetchedAt <= 30 * 60_000) || active >= 2) return old;
    active++;
    try {
        if (!await claimAiRegenSlot('wl-ai:move-rss:v2:' + ticker, { at }, 600)) return old;
        const query = newsNamesFor(ticker).query;
        const yahoo = 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' + encodeURIComponent(ticker.replace('.', '-')) + '&region=US&lang=en-US';
        const feeds = await fetchPool('yahoo', yahoo, 60, 2200);
        if (query) feeds.push(...await fetchPool('gnews', googleNewsSearchUrl(query), 100, 2200));
        const fresh = feeds.filter(a => a.url && a.publisher.name && isCompanyTitle(ticker, a.title)).map(a => ({
            ref: articleRef(a.url), title: a.title, source: a.publisher.name, host: a.sourceHost,
            via: 'rss' as const, publishedAt: a.published_utc, fetchedAt: at,
        }));
        if (!fresh.length) return old;
        const latest = await getFromCache<StoredArticle[]>(moveNewsKey(ticker));
        const merged = mergeMoveNews(Array.isArray(latest) ? latest : old, fresh, at);
        if (!await setInCache(moveNewsKey(ticker), merged, 5 * 86400)) throw new Error('archive-write');
        return merged;
    } finally { active--; }
}
