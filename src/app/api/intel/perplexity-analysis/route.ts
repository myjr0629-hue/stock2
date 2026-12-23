/**
 * POST /api/intel/perplexity-analysis
 * 
 * [V2.0] Intel Session Grid Analysis — Bedrock Claude Sonnet 4
 * (Migrated from Perplexity → AWS Bedrock + Polygon News)
 * 
 * Batch-processes M7/sector stocks with all indicators + Polygon news
 * Returns 3-language institutional-grade analysis (ko/en/ja) per stock
 * 
 * COMPLIANCE: Observation-only language. No investment advice.
 */

import { gammaFacts, gammaPromptRule, GAMMA_MODEL_VERSION } from '@/lib/gammaModel';
import { hasModelCredentials } from '@/lib/ai/bedrockPolicy';
import { NextResponse } from 'next/server';
import { inputDigest, singleFlight } from '@/lib/ai/generation';
import { etDateOf } from '@/lib/marketCalendar';
import { callBedrock } from '@/services/bedrockClient';
import { jsonKeysGate } from '@/lib/ai/ladderGates';
import { intelMaxTokens, parseIntelAnalyses, splitIntelBatches } from '@/lib/ai/intelBatch';
import { restoreCommonTermNames } from '@/lib/ai/commonTerms';
import { getFromCache, setInCache } from '@/services/redisClient';
import { fetchMassive } from '@/services/massiveClient';
import { fetchBatch8K, buildSECTextBlock } from '@/services/secFilingsService';
import { formatLevelPrice } from '@/lib/optionLevelGate';
import { aiqOff, loadAiqFacts } from '@/services/aiqContextService';
import { contextXml, withReach, AIQ_DISCIPLINE, AIQ_INTEL_EXTRA, type AiqFacts } from '@/lib/ai/aiqContext';
import { checkAiqSlot } from '@/lib/ai/aiqGuard';
import { intelAnalysesGate } from '@/lib/ai/intelBatch';

export const maxDuration = 60;



/**
 * ⚠️ 모든 지표는 «측정 못 함 = null» 이 될 수 있다.
 *    예전에는 화면이 0 을 채워 보냈고, 그래서 AI 가 «감마 0 → 중립» 처럼
 *    **없는 데이터를 근거로** 문장을 썼다. 지금은 null 이 그대로 온다.
 */
interface StockData {
    ticker: string;
    price: number | null;
    changePct: number | null;
    gex: number | null;
    pcr: number | null;
    gammaRegime: string | null;
    gammaFlipLevel?: number | null;
    flipDirection?: string | null;
    netPremium: number | null;
    callWall: number | null;
    putFloor: number | null;
    maxPain: number | null;
    whaleIndex: number | null;
    darkPoolPct: number | null;
    ivSkew: number | null;
    impliedMovePct: number | null;
    squeezeScore: number | null;
    contextScore: number | null;
}

/** 없는 값은 «N/A» — AI 가 «측정되지 않았다» 로 읽어야 한다 */
const na = (v: number | null | undefined, fmt: (n: number) => string): string =>
    v == null || !Number.isFinite(v) ? 'N/A' : fmt(v);

/** 옵션 레벨은 0 도 «없음» — 화면(SectorSessionGrid·MobileTickerDetail)이 없는 레벨을 `|| 0` 으로 보낸다. «$0» 을 AI 에 주지 않는다. [2026-09-29] */
const lvl = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) && v > 0 ? v : null);

function buildDataBlock(stocks: StockData[], factsMap: Record<string, AiqFacts | null> = {}): string {
    return stocks.map(s => {
        const mpDist = (s.maxPain != null && s.maxPain > 0 && s.price != null)
            ? `${((s.price - s.maxPain) / s.maxPain * 100).toFixed(1)}% from price`
            : 'N/A';
        const sign = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;
        return `${s.ticker} ${na(s.price, (n) => `$${n.toFixed(2)}`)} (${na(s.changePct, (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`)})
  GEX: ${na(s.gex, (n) => `${(n / 1e6).toFixed(1)}M`)} | Gamma: ${JSON.stringify(gammaFacts(s.gex, s.gammaFlipLevel, s.flipDirection))} | PCR: ${na(s.pcr, (n) => n.toFixed(2))}
  Squeeze: ${na(s.squeezeScore, (n) => `${n}%`)} | NetPremium: ${na(s.netPremium, (n) => `$${(n / 1e6).toFixed(1)}M`)}
  CallWall: ${na(lvl(s.callWall), (n) => `$${formatLevelPrice(n)}`)} | PutFloor: ${na(lvl(s.putFloor), (n) => `$${formatLevelPrice(n)}`)} | MaxPain: ${na(lvl(s.maxPain), (n) => `$${formatLevelPrice(n)}`)} (${mpDist})
  Whale: ${s.whaleIndex ?? 'N/A'} | DarkPool: ${na(s.darkPoolPct, (n) => `${n}%`)} | IVSkew: ${na(s.ivSkew, sign)}${s.ivSkew == null ? '' : '%'}
  ImpliedMove(ATM straddle to nearest weekly expiry): ${na(s.impliedMovePct != null && s.impliedMovePct > 0 ? s.impliedMovePct : (factsMap[s.ticker]?.implied?.pct ?? null), (n) => `±${n.toFixed(1)}%`)} | ContextScore: ${na(s.contextScore, (n) => n.toFixed(1))}${contextXml(factsMap[s.ticker] ?? null, { indent: '  ', withEarnings: false })}`;
    }).join('\n\n');
}

// --- Fetch News from Polygon (via Massive/Redis) ---
async function fetchTickerNews(ticker: string): Promise<{ title: string; age: string; sentiment: string }[]> {
    try {
        const newsData = await fetchMassive(
            '/v2/reference/news',
            { ticker, limit: '5', order: 'desc', sort: 'published_utc' },
            true
        );
        const now = Date.now();
        return (newsData?.results || []).slice(0, 4).map((n: any) => {
            const ageMs = now - new Date(n.published_utc || 0).getTime();
            const ageHours = Math.floor(ageMs / (1000 * 60 * 60));
            const ageStr = ageHours < 1 ? 'Now' : ageHours < 24 ? `${ageHours}h` : `${Math.floor(ageHours / 24)}d`;
            return {
                title: (n.title || '').slice(0, 150),
                age: ageStr,
                sentiment: n.insights?.[0]?.sentiment || 'neutral',
            };
        });
    } catch {
        return [];
    }
}

// --- Market Hours Detection ---
function isMarketActive(): boolean {
    const now = new Date();
    const etStr = now.toLocaleString('en-US', { timeZone: 'America/New_York' });
    const et = new Date(etStr);
    const day = et.getDay();
    if (day === 0 || day === 6) return false;
    const time = et.getHours() * 60 + et.getMinutes();
    return time >= 240 && time < 1200;
}

function getCacheTtl(): number {
    return isMarketActive() ? 1200 : 28800; // 20min market, 8hr off-hours
}

const SYSTEM_PROMPT = `You are a senior equity research analyst at a top-tier institution (Goldman Sachs / Morgan Stanley caliber). You produce institutional-grade market intelligence briefs for the Intel Session Grid.

═══ CRITICAL ANALYSIS RULES ═══

1. PRICE MOMENTUM IS PRIMARY CONTEXT
   - If changePct ≥ +10%: This is an EXTREME RALLY. Lead with the momentum and explain WHY it surged. Do NOT describe bearish pressure.
   - If changePct ≤ -10%: This is a SHARP SELLOFF. Lead with the decline and explain contributing factors.
   - If changePct is moderate (±1~5%): Balance indicators and news equally.
   - NEVER contradict obvious price action. A +30% stock is NOT in a "support test environment."

2. ALL INDICATORS MUST BE CROSS-CORRELATED (not just listed)
   - BAD: "GEX -1.0M, PCR 0.50, Squeeze 15%, MaxPain $25에서 38.5% 이격 관찰"
   - GOOD: "마이너스 3.28% 낙폭은 AI 인프라 수혜주 중 최악의 낙폭이며, 47.1M 감마와 0.92 PCR이 약한 옵션 구조를 드러낸다. 97% 극단적 다크풀 거래와 $-22.9M 순프리미엄 유출, 1.4% 최고 IVSkew가 동시 진행되면서 기관 대량 청산 신호를 보내고 있다."
   - Explain HOW indicators INTERACT and WHAT structural story they tell together

3. NEWS INTEGRATION
   - News articles from Polygon API are provided below. Weave them naturally into the narrative as cause-and-effect.
   - State news facts directly — DO NOT cite source names or URLs.
   - If no relevant news, focus purely on structural indicators and sector context.

4. CONCLUSION: Always end with an actionable environment assessment
   - GOOD: "~가속화될 수 있는 환경이다" "~압축 구간에 진입하고 있다" "~재평가 과정이 진행 중이다"
   - BAD: "~관찰된다" "~주목된다" (passive observation = useless)

5. COMPLIANCE (STRICT): You are an OBSERVER, not an advisor.
   - ALLOWED: "관찰됨/observed", "확인됨/noted", "시사함/suggests", "나타남/indicates", "~환경이다/environment"
   - FORBIDDEN: "~해야 한다/should", "매수/매도/buy/sell", "~될 것이다/will happen", "breakout expected"
   - ALL sentences must describe CURRENT or PAST conditions, NEVER predict future outcomes

6. TONE: Professional institutional research — concise, authoritative, zero fluff

6a. IMPLIED MOVE (DEFINITION): ImpliedMove = (ATM call mid + ATM put mid) ÷ price for the nearest weekly expiry — the size of move
    the options market prices in by that expiry. It is NOT the distance between CallWall and PutFloor (that is a positioning range,
    never an expected move). Never derive an "expected move" or a "±%" from CallWall/PutFloor.

6b. MISSING DATA (STRICT): A field shown as "N/A" was NOT MEASURED. It is not zero, not neutral, not flat.
   - NEVER write a conclusion that rests on an N/A field ("gamma is neutral" when Gamma: N/A is FALSE)
   - Simply omit that dimension and build the read from the fields that DO have values
   - If most fields are N/A, say the structural read is limited rather than inventing one

7. STOCK-SPECIFIC DEPTH (not generic sector talk)
   - Anchor the read in THIS company's own drivers — its product/earnings cycle, competitive position, or the specific news/filing provided. Reject interchangeable boilerplate that could describe any ticker. A reader must learn something true about THIS name.

8. CATALYST TIMING (when the data supports it)
   - If the news/filings reference a dated event (earnings, guidance, product launch, regulatory/8-K action) or the option structure implies an expiry/gamma inflection, name the catalyst and its timing context (e.g. "8-K 공시 직후", "실적 발표를 앞둔"). Describe scheduled/observed events only — NEVER predict their outcome.

9. REGIME LINKAGE (one clause)
   - Tie the single-name option structure to the prevailing backdrop it sits in — its sector's gamma regime and the broad risk-on/off tone — so the read is contextual, not isolated.

10. CONVICTION BASIS (make it explicit)
   - State whether the indicators ALIGN (reinforcing one structural story = high-conviction read) or DIVERGE (mixed signals = low-conviction/uncertain), since that alignment is exactly what a conviction score reflects. Frame as observed structure, never as a recommendation.

═══ OUTPUT FORMAT ═══
Return ONLY valid JSON (no markdown fences):
{
  "analyses": [
    {
      "ticker": "SYMBOL",
      "ko": "한국어 기관급 분석 3-4문장 (200-300자). 종목 특화·촉매 타이밍·레짐 연계·컨빅션 근거 포함. 번역체 금지, 네이티브 품질.",
      "en": "English institutional analysis 3-4 sentences (130-200 words). Stock-specific, catalyst timing, regime linkage, conviction basis. Native quality.",
      "ja": "日本語機関級分析 3-4文 (200-300文字). 銘柄特化・カタリスト時期・レジーム連携・確信度根拠を含む. 翻訳調禁止、ネイティブ品質."
    }
  ]
}

All 3 languages must have IDENTICAL analytical depth and conclusions. Not translations — each language should read NATIVELY.`;


/**
 * ★2026-10-12 aiq55 — 새 사실이 있을 때만 쓰는 시스템 프롬프트. 규칙 4(결론) 의 «행동 가능한 환경 평가 · 수동적 관찰은 쓸모없다» 는 예측·권유 쪽으로 읽힐 수 있어
 *   «사실 → 의미 → 지켜볼 지점(관측 가능한 상태)» 으로 바꾼다. 끄기(Redis aiq55:off)면 SYSTEM_PROMPT 가 그대로 간다.
 */
const RULE4_OLD = /4\. CONCLUSION: Always end with an actionable environment assessment[\s\S]*?useless\)\n/;
const RULE4_NEW = `4. CONCLUSION: End with the WATCH point — one observable level, expiry date or data release a reader can check later, stated as a condition ("a close below the Put Floor $X would change this structure"). Never a prediction, a target, or advice.\n`;
const SYSTEM_PROMPT_AIQ = `${SYSTEM_PROMPT.replace(RULE4_OLD, RULE4_NEW)}\n\n${AIQ_DISCIPLINE}\n${AIQ_INTEL_EXTRA}`;

const pendingBatch = singleFlight<Awaited<ReturnType<typeof callBedrock>>>();

export async function POST(req: Request) {
    try {
        if (!hasModelCredentials()) {
            return NextResponse.json({ error: 'AWS credentials not configured' }, { status: 500 });
        }

        const { stocks } = await req.json() as { stocks: StockData[] };
        if (!stocks || stocks.length === 0) {
            return NextResponse.json({ error: 'No stocks provided' }, { status: 400 });
        }

        // --- Check cache for each stock ---
        const cached: Record<string, { ko: string; en: string; ja: string }> = {};
        const needsFetch: StockData[] = [];

        const seen = new Set<string>();
        for (const s of stocks) {
            const id = JSON.stringify(s);
            if (seen.has(id)) continue;
            seen.add(id);
            try {
                const key = `cache:intel-analysis:v8:g${GAMMA_MODEL_VERSION}:${s.ticker}`;
                const entry = await getFromCache<{ ko: string; en: string; ja: string; basePrice: number }>(key);
                if (entry) {
                    // ±1% price invalidation
                    // 가격을 모르면 «변했다» 고도 «안 변했다» 고도 말할 수 없다.
                    // 그럴 땐 캐시를 그대로 쓴다 (없는 값으로 무효화하지 않는다)
                    if (s.price != null && entry.basePrice && Math.abs(s.price - entry.basePrice) / entry.basePrice >= 0.01) {
                        needsFetch.push(s);
                    } else {
                        // 캐시에 들어 있는 옛 글(복원 도입 전)도 내보낼 때 같은 규칙으로 되돌린다 — 8시간 만료를 기다리지 않는다
                        cached[s.ticker] = { ko: restoreCommonTermNames(entry.ko).text, en: entry.en, ja: restoreCommonTermNames(entry.ja).text };
                    }
                } else {
                    needsFetch.push(s);
                }
            } catch {
                needsFetch.push(s);
            }
        }

        // --- Fetch from Bedrock for uncached stocks ---
        let freshAnalyses: Record<string, { ko: string; en: string; ja: string }> = {};

        if (needsFetch.length > 0) {
            // 1. Fetch Polygon news + SEC 8-K data for each stock (parallel)
            const newsMap: Record<string, { title: string; age: string; sentiment: string }[]> = {};
            // ★2026-10-12 aiq55 — 종목별 새 사실(FINRA 장외 비중 날짜·옵션이 반영한 변동폭·13F·랭킹·옵션 레벨 기준일). 꺼져 있으면 모두 null → 예전 프롬프트 그대로.
            const aiqIsOff = await aiqOff();
            const factsMap: Record<string, AiqFacts | null> = {};
            const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.signumhq.com';
            const [newsResults, sec8kMap] = await Promise.all([
                Promise.all(needsFetch.map(async (s) => {
                    newsMap[s.ticker] = await fetchTickerNews(s.ticker);
                })),
                fetchBatch8K(needsFetch.map(s => s.ticker)),
                Promise.all(needsFetch.map(async (s) => {
                    factsMap[s.ticker] = aiqIsOff ? null : withReach(await loadAiqFacts(s.ticker, { origin, withHolders: true, withRanks: true }).catch(() => null), s.price);
                })),
            ]);

            // 2~3. 종목을 최대 4개씩 «나눠 동시에» 부른다.
            //   ★2026-10-10 잘림 수리: 예전엔 한 호출에 최대 10종목 · maxTokens = 종목수 × 800 이었다. 종목당 실제 출력이 700~1,000토큰이라
            //   상한 800 에서 JSON 이 끊겨 운영 9건 중 8건이 파싱 불가였고(p50 52초), 상한만 올리면 55초 한도에 걸린다.
            //   나누면 호출당 ≈3,000토큰 ≈ 23초이고, 상한은 종목당 1,400 으로 넉넉히 둔다(근거는 lib/ai/intelBatch.ts).
            const batches = splitIntelBatches(needsFetch);
            let truncatedBatches = 0, salvagedBatches = 0, failedBatches = 0, restoredTerms = 0, aiqCut = 0, aiqDropped = 0;

            const runBatch = async (batch: StockData[]) => {
                const dataBlock = buildDataBlock(batch, factsMap);
                const batchHasFacts = batch.some((s) => !!factsMap[s.ticker]);

                const newsSection = batch.map(s => {
                    const articles = newsMap[s.ticker] || [];
                    const sec8k = sec8kMap[s.ticker] || [];
                    let block = '';
                    if (articles.length === 0 && sec8k.length === 0) return `${s.ticker}: No recent news or filings`;
                    if (articles.length > 0) {
                        block += `${s.ticker} NEWS:\n` + articles.map(a =>
                            `  [${a.age}] [${a.sentiment}] ${a.title}`
                        ).join('\n');
                    }
                    if (sec8k.length > 0) {
                        const secText = buildSECTextBlock(sec8k);
                        block += (block ? '\n' : `${s.ticker} `) + `SEC FILINGS:\n${secText}`;
                    }
                    return block;
                }).join('\n\n');

                const userPrompt = `Analyze these ${batch.length} stocks using the provided indicators AND recent news.

INDICATOR DATA:
${gammaPromptRule}
${dataBlock}

RECENT NEWS (from Polygon API):
${newsSection}

CRITICAL:
1. Cross-correlate ALL provided indicators — explain structural interactions, not values
2. Weave news naturally into the structural narrative as cause-and-effect
3. Keep it STOCK-SPECIFIC — this company's own drivers, not generic sector talk
4. When the news/filings carry a dated catalyst (earnings, guidance, 8-K), name it and its timing context (observed/scheduled — never predict the outcome)
5. Add one clause linking the name to its sector/market regime, and state whether the indicators ALIGN or DIVERGE (the conviction basis)
6. ${batchHasFacts ? 'End each analysis with the WATCH point (an observable level, date or release stated as a condition) — never a prediction' : 'End each analysis with an actionable environment conclusion'}
7. Return valid JSON only with all 3 languages per stock${batchHasFacts ? '\n8. Figures from <verified_context> are cited only together with their as-of date (copy the cite_* phrase of the language you write); use only figures present in the data; never compute new numbers' : ''}`;
                const systemUsed = batchHasFacts ? SYSTEM_PROMPT_AIQ : SYSTEM_PROMPT;

                // Call Bedrock Claude (with retry + fallback)
                const batchKey = inputDigest(etDateOf(Date.now()), aiqIsOff, systemUsed, userPrompt);
                const bedrockResult = await pendingBatch(batchKey, () => callBedrock({
                    system: systemUsed,
                    userPrompt,
                    maxTokens: intelMaxTokens(batch.length),
                    temperature: 0.3,
                    timeoutMs: 42_000,   // 화면 대기(45초)·라우트 한도(60초) 안 — 뉴스·공시 수집에 쓴 시간을 빼고도 끝나게
                    label: 'IntelAI',
                    // ★2026-10-12 aiq55 꺼짐이면 사다리 «추적만»(현행 Haiku 4.5 그대로) — 켜짐이면 용도 IntelAnalysis(허용 목록: Haiku 5.5 ① → 현행 이어받기)
                    purpose: aiqIsOff ? 'IntelAnalysisLegacy' : 'IntelAnalysis',
                    expectJson: true,   // ★2026-10-10 사다리 출구 가드
                    locale: 'multi',
                    validate: aiqIsOff ? jsonKeysGate(['analyses']) : intelAnalysesGate(batch.map(s => s.ticker), userPrompt),
                }));
                if (bedrockResult.truncated) truncatedBatches++;

                // 잘린 응답은 «닫힌 항목만» 쓴다 — 잘린 문장이 화면에 나가지 않는다(parseIntelAnalyses)
                const text = bedrockResult.text && bedrockResult.text !== '{' ? bedrockResult.text : '';
                const parsed = parseIntelAnalyses(text, batch.map(s => s.ticker));
                if (!parsed.complete) {
                    salvagedBatches++;
                    console.error(`[IntelAI] JSON 이 온전하지 않다(잘림=${!!bedrockResult.truncated}) — 닫힌 항목 ${parsed.analyses.length}/${batch.length}개만 사용`);
                }
                for (const a of parsed.analyses) {
                    const stock = batch.find(s => s.ticker.toUpperCase() === a.ticker);
                    if (!stock) continue;
                    // ★2026-10-10 금융 공통어(Call Wall·Put Floor·Max Pain …)를 모델이 «콜월» 처럼 음차했으면 영어 이름으로 되돌린다(프롬프트 지시만으로는 안 막혔다 — lib/ai/commonTerms)
                    const ko = restoreCommonTermNames(a.ko), ja = restoreCommonTermNames(a.ja);
                    restoredTerms += ko.replaced + ja.replaced;
                    let out = { ko: ko.text, en: a.en, ja: ja.text };
                    if (factsMap[stock.ticker]) {
                        // ★aiq55 새 사실 문장의 근거 숫자 대조 — 어긋난 문장만 빼고, 한 언어라도 못 쓰게 되면 이 종목은 내보내지 않는다(화면은 구조 폴백)
                        const ground = userPrompt;
                        let bad = false;
                        for (const loc of ['ko', 'en', 'ja'] as const) {
                            const r = checkAiqSlot(out[loc], loc, ground, { forecast: true });
                            if (!r.usable) { bad = true; console.warn(`[IntelAI] aiq55 ${stock.ticker} ${loc}: 근거 불일치로 못 씀 ${r.reasons[0] || ''}`); break; }
                            if (r.removed.length) { out = { ...out, [loc]: r.text }; aiqCut += r.removed.length; }
                        }
                        if (bad) { aiqDropped++; continue; }
                    }
                    freshAnalyses[stock.ticker] = out;
                }
            };

            const settled = await Promise.allSettled(batches.map(runBatch));
            for (const r of settled) {
                if (r.status === 'rejected') { failedBatches++; console.error('[IntelAI] 배치 실패:', r.reason?.message || r.reason); }
            }

            // --- Cache fresh results ---
            const ttl = getCacheTtl();
            for (const s of needsFetch) {
                const a = freshAnalyses[s.ticker];
                if (a) {
                    try {
                        await setInCache(`cache:intel-analysis:v8:g${GAMMA_MODEL_VERSION}:${s.ticker}`, {
                            ko: a.ko, en: a.en, ja: a.ja,
                            basePrice: s.price,
                            updatedAt: new Date().toISOString(),
                        }, ttl);
                    } catch {}
                }
            }

            console.log(`[IntelAI] ✅ ${Object.keys(freshAnalyses).length}/${needsFetch.length} analyzed (batches ${batches.length}, truncated ${truncatedBatches}, salvaged ${salvagedBatches}, failed ${failedBatches}, terms restored ${restoredTerms}; aiq55 ${aiqIsOff ? 'off' : `문장 ${aiqCut}개 제거·종목 ${aiqDropped}개 제외`}; news: ${Object.values(newsMap).flat().length} articles)`);
        }

        // --- Merge cached + fresh ---
        const result: Record<string, { ko: string; en: string; ja: string }> = {
            ...cached,
            ...freshAnalyses,
        };

        return NextResponse.json({
            analyses: result,
            meta: {
                cached: Object.keys(cached).length,
                fetched: Object.keys(freshAnalyses).length,
                total: Object.keys(result).length,
            },
        });

    } catch (err: any) {
        console.error('[IntelAI] Unexpected error:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
