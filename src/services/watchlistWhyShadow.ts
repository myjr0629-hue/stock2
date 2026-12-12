import { GAMMA_MODEL_VERSION } from '@/lib/gammaModel';
import { runLadder } from '@/lib/ai/llmLadder';
import { withFreshTier, FreshTierSkipped } from '@/lib/ai/freshTier';
import { checkWhy, WHY_SYSTEM, type WhyFacts } from '@/lib/ai/watchlistWhy';
import { WL_LINE_LOCALES } from '@/lib/ai/watchlistLine';
import type { AiLineLocale, WatchlistWhyLine } from '@/lib/app/watchlistAiLine';
import { setInCache } from './redisClient';

export const WHY_SWITCH = 'wl-ai:v2';
export const whyKey = (loc: AiLineLocale, ticker: string, day: string) => `wl-ai:shadow:g${GAMMA_MODEL_VERSION}:${loc}:${ticker}:${day}`;
export interface WhyShadow {
    ticker: string; day: string; loc: AiLineLocale; at: number; retryAt: number;
    status: 'ai' | 'rule' | 'guard' | 'skipped' | 'nodata'; provider?: string; reasons: string[];
    facts: WhyFacts | null; evidenceId?: string | null; line?: WatchlistWhyLine;
}
export function shadowView(doc: WhyShadow | null, ticker: string, loc: AiLineLocale, day: string, now: number) {
    return doc?.ticker === ticker && doc.loc === loc && doc.day === day && doc.at <= now ? doc : null;
}

export async function generateWhy(ticker: string, day: string, facts: WhyFacts | null, reserve: () => Promise<boolean>) {
    const at = Date.now();
    let status: WhyShadow['status'] = 'nodata';
    let provider: string | undefined;
    let reasons: string[] = [];
    let result: ReturnType<typeof checkWhy> | undefined;
    if (facts && facts.until > at && facts.session !== 'reference') {
        // 근거가 없으면 모델도 인과를 보탤 수 없다. 비용 없이 같은 출구를 거친다.
        let raw = '{"id":null,"topic":null}';
        status = 'rule';
        try {
            if (facts.causes.some(c => c.kind !== 'peer')) {
                if (!await reserve()) throw new FreshTierSkipped(['daily-cap']);
                const res = await withFreshTier(() => runLadder({
                    purpose: 'WatchlistLine', watchlistWhy: true, locale: 'multi', system: WHY_SYSTEM,
                    userPrompt: JSON.stringify(facts), expectJson: true, maxTokens: 320, timeoutMs: 32_000,
                    validate: text => { const c = checkWhy(text, facts); reasons = c.reasons; return { ok: c.ok, reasons }; },
                }, async () => { throw new FreshTierSkipped(['no-legacy']); }), { sonnet: true });
                raw = res.text; provider = res.provider; status = 'ai';
            }
            result = checkWhy(raw, facts);
            reasons = result.reasons;
            if (!result.ok) status = 'guard';
        } catch (e) {
            status = reasons.length || (e instanceof FreshTierSkipped && e.trail.some(x => /:(?:json|guard|truncated|empty)/.test(x))) ? 'guard' : 'skipped';
            if (!reasons.length) reasons = e instanceof FreshTierSkipped ? e.trail.map(s => s.split(':').slice(0,2).join(':')) : ['unavailable'];
        }
    }
    const writes = await Promise.all(WL_LINE_LOCALES.map(loc => {
        const line = result?.ok && result.lines && facts && facts.session !== 'reference' ? {
            why: result.lines[loc], next: facts.next?.text[loc] ?? null, until: facts.until, session: facts.session, change: facts.change,
        } : undefined;
        const doc: WhyShadow = { ticker, day, loc, at, status, provider, reasons, facts, evidenceId: result?.id,
            retryAt: line?.until ?? at + 5 * 60_000, line };
        return setInCache(whyKey(loc, ticker, day), doc, 36 * 3600);
    }));
    if (writes.includes(false)) throw new Error('shadow-write');
}
