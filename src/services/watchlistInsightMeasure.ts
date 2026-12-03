/**
 * 내 종목 해석 실측(12/4) — 저장 0. 로컬 CLI(scripts/wl-insight-measure.ts)와 운영 점검(/api/cron/watchlist-ai-line?dry=1)이 같이 쓴다.
 * 행·근거·모델 호출은 운영 생성(generateLines)과 같은 재료, 결과는 emit 으로만 내보낸다.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { buildLineFacts, WL_LINE_LOCALES, WL_LINE_PURPOSE } from '@/lib/ai/watchlistLine';
import { rankStockContext } from '@/lib/ai/watchlistDepth';
import { buildWatchlistV3Prompt, checkWatchlistV3Insight, checkWatchlistV3Output, watchlistNumericSignature, wlV3System } from '@/lib/ai/watchlistV3';
import { isFreshTierSkipped, withFreshTier, type FreshTierSkipped } from '@/lib/ai/freshTier';
import type { AiLineLocale } from '@/lib/app/watchlistAiLine';

export type Attempt = { provider: 'a55' | 'oa' | null };
export const attempt = new AsyncLocalStorage<Attempt>();

export type Dependencies = {
    batch: (tickers: string[], mode: 'price') => Promise<{ results: { ticker: string; realtime?: unknown }[] }>;
    evidence: (tickers: string[]) => Promise<{ stockInput: (ticker: string) => import('@/lib/ai/watchlistDepth').StockContextInput }>;
    model: (opts: import('@/services/bedrockClient').CallBedrockOptions) => Promise<Pick<import('@/services/bedrockClient').CallBedrockResult, 'text' | 'provider'>>;
};

function candidateFields(raw: string) {
    let obj;
    try { obj = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { /* json 탈락 */ }
    const locales = (v: any): Record<AiLineLocale, string | null> => ({
        ko: typeof v?.ko === 'string' ? v.ko : null,
        en: typeof v?.en === 'string' ? v.en : null,
        ja: typeof v?.ja === 'string' ? v.ja : null,
    });
    const chips = [obj, obj?.options_map, obj?.optionsMap, obj?.chips, obj?.line, obj?.lines].find(v => typeof v?.ko === 'string');
    return { chips: locales(chips), insight: locales(obj?.insight) };
}

export async function measure(args: string[], deps: Dependencies, emit: (row: object) => void, opts: { variant?: 'b' } = {}) {
    const tickers = [...new Set(args.flatMap(a => a.split(',')).map(canonicalShareClass))];
    if (!tickers.length || tickers.some(t => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(t))) throw Error('ticker-list');
    let passed = 0, called = 0;
    const reasonCounts: Record<string, number> = {};
    for (let i = 0; i < tickers.length; i += 30) {
        const group = tickers.slice(i, i + 30);
        const [batch, evidence] = await Promise.all([
            deps.batch(group, 'price').catch(() => null), deps.evidence(group).catch(() => null),
        ]);
        const rows = new Map(batch?.results.map(r => [r.ticker, r.realtime] as const));
        let index = 0;
        async function worker() {
            while (index < group.length) {
                const ticker = group[index++];
                const f = buildLineFacts(ticker, rows.get(ticker));
                if (f && opts.variant) f.insightVariant = opts.variant;
                const slot: Attempt = { provider: null };
                const start = Date.now();
                let reasons: string[] = [], fields = candidateFields(''), chipFallback = false, insightOk = false;
                let provider: string | null = null, shownChips: Partial<Record<AiLineLocale, string>> | undefined;
                if (!batch || !evidence || !f) reasons = [!batch ? 'batch-error' : !evidence ? 'evidence-error' : 'nodata'];
                else {
                    const rank = rankStockContext({ ...evidence.stockInput(ticker), implied: f.implied, darkPool: f.darkPool }, start);
                    f.contextText = rank.lines.join('\n');
                    f.topLine = rank.topLine;
                    try {
                        const res = await attempt.run(slot, () => withFreshTier(() => deps.model({
                            system: wlV3System(f), userPrompt: buildWatchlistV3Prompt(f), maxTokens: 700,
                            temperature: 0.2, timeoutMs: 15_000, locale: 'multi', expectJson: true,
                            label: WL_LINE_PURPOSE, purpose: WL_LINE_PURPOSE,
                        })));
                        provider = res.provider ?? slot.provider;
                        fields = candidateFields(res.text);
                        const check = checkWatchlistV3Output(res.text, f);
                        reasons = check.reasons;
                        chipFallback = !!check.chipFallback;
                        shownChips = check.text;
                        // 칩만 탈락한 경우도 세 언어 해석 통과율에는 반영한다.
                        insightOk = check.ok || (WL_LINE_LOCALES.every(l =>
                            !checkWatchlistV3Insight(fields.insight[l] ?? '', l, f).length) &&
                            new Set(WL_LINE_LOCALES.map(l => watchlistNumericSignature(fields.insight[l] ?? ''))).size === 1);
                        if (insightOk) passed++;
                    } catch (error) {
                        provider = slot.provider;
                        const trail = isFreshTierSkipped(error) ? (error as FreshTierSkipped).trail : [];
                        const first = trail.find(t => provider && t.startsWith(provider + ':'));
                        reasons = [first || (isFreshTierSkipped(error) ? 'fresh-skip' : 'model-error')];
                    }
                }
                if (provider) called++;
                for (const reason of reasons) {
                    const code = reason.replace(/^(?:ko|en|ja):/, '');
                    reasonCounts[code] = (reasonCounts[code] || 0) + 1;
                }
                emit({ ticker, session: f?.quote.session ?? null, chips: shownChips ?? fields.chips, insight: fields.insight,
                    chipFallback, insightOk, reasons, ok: reasons.length === 0, ms: Date.now() - start, provider });
            }
        }
        await Promise.all([worker(), worker()]);
    }
    emit({ type: 'summary', requested: tickers.length, called, passed, passRate: passed / tickers.length,
        modelPassRate: called ? passed / called : null, reasonCounts });
}
