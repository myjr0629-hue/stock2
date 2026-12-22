import { mgetFromCache } from '@/services/redisClient';
import { YAHOO_CACHE_KEYS as K, type YahooQuote } from '@/services/yahooFinanceHub';
import { ARCHIVE_KEY_PREFIX, DIGEST_REDIS_KEY, type ArchiveDoc } from '../news/pulseArchive';
import { etDateOf } from '../marketCalendar';
import { tacticalFedwatchFrom } from '../ai/tacticalDrivers';
import { buildShockBackdrop, LIMITS, type Evidence, type Facts, type ShockBackdrop } from './event';
import { getDealerGamma } from '@/services/dealerGamma';
import type { GuardianCore } from '@/services/guardian/guardianCore';

const usable = (q: YahooQuote | null) => q && q.source !== 'DEFAULT' && Number.isFinite(q.price) ? q : null;
export async function storedBackdrop(now: number) {
    const quotes = await mgetFromCache<YahooQuote>([K.IDX_NASDAQ, K.IDX_DOW, K.IDX_SPX, K.NQ, K.SPX, K.TNX, K.VIX]);
    const [nasdaq, dow, spx, nq, es, tnx, vix] = quotes.map(usable);
    return buildShockBackdrop({ nowMs: now, nasdaq, dow, spx, nq, es, us10y: tnx ? {
        level: tnx.price, chgAbs: tnx.change, symbolUsed: '^TNX', marketTime: tnx.marketTime, lastChangeAt: tnx.lastChangeAt, source: tnx.source,
    } : null }, vix?.marketTime ? { level: vix.price, pct: vix.changePct, asOf: vix.marketTime, lastChangeAt: vix.lastChangeAt } : null);
}
// The digest holds only the latest ten items. The report that explains an overnight move is often
// older than that, so add the archived items from the same six-hour evidence window.
export function shockNews(digest: Evidence[], archive: (ArchiveDoc | null)[], now: number): Evidence[] {
    const seen = new Set(digest.map(n => n?.id));
    const older = archive.flatMap(doc => Array.isArray(doc?.items) ? doc.items : [])
        .filter(n => n?.id && !seen.has(n.id) && seen.add(n.id) && n.summaryEN && n.source && Date.parse(n.publishedAt) >= now - 6 * LIMITS.window && Date.parse(n.publishedAt) <= now)
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 30)
        .map(({ id, summaryEN, source, publishedAt }) => ({ id, headline: summaryEN, source, publishedAt }));
    return [...digest, ...older];
}
export async function storedContext(backdrop: ShockBackdrop, now: number): Promise<Facts> {
    const [rows, dealer] = await Promise.all([mgetFromCache<any>([
        DIGEST_REDIS_KEY, 'fedwatch:latest', 'cnn:feargreed', 'gcore:v3', 'guardian:snapshot:v3:lastgood:ko', K.DXY, K.BTC, K.OIL,
        ARCHIVE_KEY_PREFIX + etDateOf(now), ARCHIVE_KEY_PREFIX + etDateOf(now - 6 * LIMITS.window),
    ]), getDealerGamma('SPY').catch(() => null)]);
    const [digest, fed, fear, core, last, dollar, btc, oil, today, earlier] = rows;
    const fresh = (at?: string) => { const ms = Date.parse(at || ''); return ms <= now && ms >= now - 96 * LIMITS.window; };
    const fw = tacticalFedwatchFrom(fed, null, now);
    const context: Record<string, unknown> = {};
    if (dealer?.date && dealer.date === backdrop.cash.sessionDate) {
        context.spyDealerGamma = { date: dealer.date, gex: dealer.gex, polarity: dealer.polarity, percentile: dealer.percentile, samples: dealer.samples };
    }
    if (fw) context.fedWatch = { ...fw, daysUntilFomcAtScrape: fed.daysUntilFomc };
    if (Number.isFinite(fear?.score)) context.fearGreed = { score: fear.score, asOf: fear.updatedAt };
    for (const [name, quote] of Object.entries({ dollar, btc, oil })) {
        if (usable(quote) && fresh(quote.marketTime)) context[name] = { level: quote.price, pct: quote.changePct, asOf: quote.marketTime };
    }
    const snap: GuardianCore | undefined = [core, last].find(s => fresh(s?.timestamp) && s?.sectors?.length);
    if (snap) {
        const gamma = snap.gammaShield;
        if (gamma && fresh(gamma.updatedAt) && (gamma.spyGex != null || gamma.qqqGex != null)) {
            context.dealerGamma = { asOf: gamma.updatedAt, regime: gamma.gexLevel, index: gamma.gexIndex, spyGex: gamma.spyGex, qqqGex: gamma.qqqGex };
        }
        if (Number.isFinite(snap.rlsi?.score)) context.rlsi = { score: snap.rlsi.score, snapshotAt: snap.timestamp };
        context.sectorNetPremium = snap.sectors.filter(s => s.instFlow && Number.isFinite(s.instFlow.totalNetPremium) && s.instFlow.totalNetPremium !== 0)
            .map(s => ({ sector: s.id, netPremium: s.instFlow!.totalNetPremium, capturedAt: snap.timestamp }))
            .sort((a, b) => Math.abs(b.netPremium) - Math.abs(a.netPremium)).slice(0, 6);
    }
    return { backdrop, news: shockNews(digest?.items || [], [today, earlier], now), context };
}
