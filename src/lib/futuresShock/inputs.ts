import { buildBackdrop, type MarketBackdrop } from '../marketBackdrop';
import { mgetFromCache } from '@/services/redisClient';
import { YAHOO_CACHE_KEYS as K, type YahooQuote } from '@/services/yahooFinanceHub';
import { DIGEST_REDIS_KEY } from '../news/pulseArchive';
import { tacticalFedwatchFrom } from '../ai/tacticalDrivers';
import { recentNews, LIMITS, type Facts } from './event';
import { getDealerGamma } from '@/services/dealerGamma';
import type { GuardianCore } from '@/services/guardian/guardianCore';

const usable = (q: YahooQuote | null) => q && q.source !== 'DEFAULT' && Number.isFinite(q.price) ? q : null;
export async function storedBackdrop(now: number) {
    const quotes = await mgetFromCache<YahooQuote>([K.IDX_NASDAQ, K.IDX_DOW, K.IDX_SPX, K.NQ, K.SPX, K.TNX]);
    const [nasdaq, dow, spx, nq, es, tnx] = quotes.map(usable);
    const b = buildBackdrop({ nowMs: now, nasdaq, dow, spx, nq, es, us10y: tnx ? {
        level: tnx.price, chgAbs: tnx.change, symbolUsed: '^TNX', marketTime: tnx.marketTime, source: tnx.source,
    } : null });
    const esAt = Date.parse(b.futures.esAsOf || '');
    if (!(esAt <= now && esAt >= now - LIMITS.fresh)) { b.futures.es = null; b.futures.esAsOf = null; }
    return b;
}
export async function storedContext(backdrop: MarketBackdrop, now: number): Promise<Facts> {
    const [rows, dealer] = await Promise.all([mgetFromCache<any>([
        DIGEST_REDIS_KEY, 'fedwatch:latest', 'cnn:feargreed', 'gcore:v1', 'guardian:snapshot:lastgood:ko', K.VIX, K.DXY, K.BTC, K.OIL,
    ]), getDealerGamma('SPY').catch(() => null)]);
    const [digest, fed, fear, core, last, vix, dollar, btc, oil] = rows;
    const fresh = (at?: string) => { const ms = Date.parse(at || ''); return ms <= Date.parse(backdrop.clock.iso) && ms >= now - 96 * LIMITS.window; };
    const fw = tacticalFedwatchFrom(fed, null, now);
    const context: Record<string, unknown> = {};
    if (dealer?.date && dealer.date === backdrop.cash.sessionDate) {
        context.spyDealerGamma = { date: dealer.date, gex: dealer.gex, polarity: dealer.polarity, percentile: dealer.percentile, samples: dealer.samples };
    }
    if (fw) context.fedWatch = { ...fw, daysUntilFomcAtScrape: fed.daysUntilFomc };
    if (Number.isFinite(fear?.score)) context.fearGreed = { score: fear.score, asOf: fear.updatedAt };
    for (const [name, quote] of Object.entries({ vix, dollar, btc, oil })) {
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
    return { backdrop, news: recentNews(digest?.items || [], now), context };
}
