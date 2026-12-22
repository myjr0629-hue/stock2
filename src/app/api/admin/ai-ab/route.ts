/**
 * POST /api/admin/ai-ab — 품질 비교 (같은 실제 입력을 현행(Bedrock Haiku 4.5)과 Haiku 5.5(Anthropic API)로 나란히)
 *
 * 입력은 «운영이 실제로 보낸 프롬프트»다 — 사다리 입구가 캡처 스위치(llm:cap:on)가 켜진 동안 용도별로 보관한 것(llm:cap:{용도}, 4일).
 * 지어낸 입력은 쓰지 않는다. 캡처가 모자란 용도는 표본 수를 그대로 돌려준다(부족하다고 보고한다).
 *
 * 요청: { purpose, from?:0, count?:3, effort?:'low'|'medium'|'high', thinking?:'disabled', list?:true, maxTokens?:n }
 *   list:true  → 보관된 입력 수·언어 분포만
 *   maxTokens  → 캡처된 상한 대신 이 값으로 두 모델을 돌린다(최대 16000) — «상한이 잘림의 원인인가» 를 가리거나 실제 출력 길이 분포를 잴 때
 *   skipLegacy:true → 현행(AWS) 호출을 건너뛰고 Haiku 5.5 만 돌린다(분당 10건 한도를 아끼며 프롬프트 변형만 비교할 때)
 *   h55SystemSuffix:'…' → Haiku 5.5 호출의 system 끝에만 덧붙인다(예: 언어 지시 강화안 시험). 현행 쪽은 캡처 그대로. 운영 프롬프트는 바뀌지 않는다.
 *   h55UserReplace:{"원문":"바꿀말",…} → Haiku 5.5 호출의 사용자 메시지(입력 데이터)에서 문자열을 바꿔 보낸다(예: 입력에 섞인 한국어 섹터명을 영어로 — 입력 쪽 원인 시험). 운영 입력은 바뀌지 않는다.
 *   TickerNews → 현행 쪽은 Bedrock Haiku 가 아니라 Amazon Nova Lite(운영 경로와 같다). 건별로 제목마다 한·일 통과 여부(news)를 붙인다.
 *   그 외      → from 부터 count 건을 돌린다(한 요청은 라우트 한도 60초 안 — 38초 넘으면 새 입력을 시작하지 않고 next 를 돌려준다)
 * 응답: 건별 { locale, legacy:{ms,usage,costUsd,chars,gate,text}, h55:{…, provider} } — 가드는 lib/ai/ladderGates.evaluateOutput 하나(두 모델에 같은 잣대).
 * 인증: Authorization: Bearer <CRON_SECRET>. 키 값은 응답·로그에 없다.
 */
import { bedrockFallbackAllowed } from '@/lib/ai/bedrockPolicy';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { BedrockRuntimeClient, InvokeModelCommand, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { adminAuthorized } from '@/lib/ai/adminAuth';
import { financeTermsRule } from '@/lib/ai/commonTerms';
import { evaluateOutput } from '@/lib/ai/ladderGates';
import { newsItemVerdicts, titlesFromNewsPrompt } from '@/lib/ai/tickerNewsGuard';
import { LLM_KEYS, defaultCallAnthropic, LadderRungError, TRACKED_PURPOSES } from '@/lib/ai/llmLadder';
import { shapeH55Body, type Effort } from '@/lib/ai/llmRequest';
import { costOf, type PriceModel } from '@/lib/ai/llmPricing';
import { currentCycle, cycleSpentUsd, tierStopUsd } from '@/lib/ai/creditCycle';
import { upstashStore } from '@/lib/ai/llmStore';
import { defaultCallOpenAI, isOaModel, oaCost, oaMonthId, oaMonthlyCapUsd, openaiKeyFromEnv, OaCallError, OA_KEYS } from '@/lib/ai/openaiTier';
import { recordTestSpend } from '@/lib/ai/llmTestSpend';
import { reserveBedrockSlot, BEDROCK_CLIENT_RETRY } from '@/services/bedrockRateLimit';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;   // 2026-11-07: OpenAI 후보 비교(장마감 리포트 8천 토큰 출력)가 60초를 넘을 수 있다 — Anthropic 경로는 여전히 호출당 58초 상한

const LEGACY_MODEL = 'global.anthropic.claude-haiku-4-5-20251001-v1:0';

interface Captured {
    t: number; purpose: string; system: string; userPrompt: string; maxTokens: number;
    temperature: number | null; jsonPrefill: boolean; locale: 'ko' | 'en' | 'ja' | 'multi' | null; expectJson?: boolean | 'array';
}

let _client: BedrockRuntimeClient | null = null;
const bedrock = () => (_client ||= new BedrockRuntimeClient({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID!, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY! },
    ...BEDROCK_CLIENT_RETRY,
}));

const usageOf = (u: any) => ({ input: Number(u?.input_tokens) || 0, output: Number(u?.output_tokens) || 0, cacheWrite: Number(u?.cache_creation_input_tokens) || 0, cacheRead: Number(u?.cache_read_input_tokens) || 0 });

/** 현행 호출을 «그대로» 재현 — 같은 system·temperature·프리필, 스로틀이면 운영과 같이 us. 프로필로 한 번 더 */
async function runLegacy(c: Captured) {
    const t0 = Date.now();
    const profiles = [LEGACY_MODEL, 'us.anthropic.claude-haiku-4-5-20251001-v1:0'];
    let lastErr = '';
    for (let k = 0; k < profiles.length; k++) {
        try {
            if (!(await bedrockFallbackAllowed())) return { ok: false as const, ms: 0, error: 'skipped' };
            const messages: any[] = [{ role: 'user', content: c.userPrompt }];
            if (c.jsonPrefill) messages.push({ role: 'assistant', content: '{' });
            await reserveBedrockSlot('ai-ab');
            const res = await Promise.race([
                bedrock().send(new InvokeModelCommand({
                    modelId: profiles[k], contentType: 'application/json', accept: 'application/json',
                    body: JSON.stringify({ anthropic_version: 'bedrock-2023-05-31', max_tokens: c.maxTokens, temperature: c.temperature ?? 0.3, system: c.system.includes('<finance_terms>') ? c.system : financeTermsRule() + c.system, messages }),
                })),
                new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout 45s')), 45_000)),
            ]);
            const body = JSON.parse(new TextDecoder().decode(res.body));
            let text = (body.content?.[0]?.text || '').replace(/```json/g, '').replace(/```/g, '').trim();
            if (c.jsonPrefill) text = '{' + text;
            const usage = usageOf(body.usage);
            return { ok: true as const, ms: Date.now() - t0, text, usage, costUsd: costOf(usage, 'haiku-4.5'), stop: body.stop_reason || null, profile: k === 0 ? 'global' : 'us' };
        } catch (e: any) {
            lastErr = `${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 160)}`;
            if (!/Throttl|Too many/i.test(lastErr)) break;
        }
    }
    return { ok: false as const, ms: Date.now() - t0, error: lastErr };
}

let _nova: BedrockRuntimeClient | null = null;
const novaClient = () => (_nova ||= new BedrockRuntimeClient({
    region: 'us-east-1',
    credentials: process.env.AWS_ACCESS_KEY_ID ? { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY! } : undefined,
    maxAttempts: 2,
}));

/** 종목 뉴스의 현행 경로(Amazon Nova Lite, Converse) 재현 — ticker-news/route.ts 의 legacy 와 같은 모델·상한·temperature */
async function runNova(c: Captured) {
    const t0 = Date.now();
    try {
        if (!(await bedrockFallbackAllowed())) return { ok: false as const, ms: 0, error: 'skipped' };
        const r = await Promise.race([
            novaClient().send(new ConverseCommand({
                modelId: 'us.amazon.nova-lite-v1:0',
                system: [{ text: c.system }],
                messages: [{ role: 'user', content: [{ text: c.userPrompt }] }],
                inferenceConfig: { maxTokens: Math.min(c.maxTokens || 2000, 4000), temperature: c.temperature ?? 0.3 },
            })),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout 45s')), 45_000)),
        ]);
        const text = (r.output?.message?.content || []).map((x: any) => x.text || '').join('').trim();
        const usage = { input: Number(r.usage?.inputTokens) || 0, output: Number(r.usage?.outputTokens) || 0, cacheWrite: 0, cacheRead: 0 };
        return { ok: true as const, ms: Date.now() - t0, text, usage, costUsd: costOf(usage, 'nova-lite'), stop: r.stopReason === 'max_tokens' ? 'max_tokens' : (r.stopReason || null), profile: 'nova-lite' };
    } catch (e: any) {
        return { ok: false as const, ms: Date.now() - t0, error: `${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 160)}` };
    }
}

/**
 * 시험 호출은 «증가분(extra)» 등급 — 크레딧이 빠듯하면 사용자 글보다 먼저 멈춘다(2026-11-06, lib/ai/creditCycle).
 * Anthropic 을 부르기 «직전마다» 확인한다(여러 건 요청의 중간에 정지선에 닿아도 나머지는 부르지 않는다). 지금 값(캐시 없음).
 */
async function experimentShed(): Promise<string | null> {
    const cyc = await currentCycle(upstashStore, Date.now());
    const spentNow = (await cycleSpentUsd(upstashStore, cyc)).total;
    const stop = tierStopUsd('extra', cyc.amountUsd);
    return spentNow >= stop ? `credit-shed: ${cyc.id} $${spentNow.toFixed(2)} >= $${stop.toFixed(2)}` : null;
}

/** 비교 전용 모델 허용 목록 — adhoc 비교에서만 Sonnet 5.5 를 허용한다(2026-10-11 «해석의 깊이» 시험: 딥 분석 후보와 판정자). raw 통과는 여전히 haiku-5-5 고정. */
const ADHOC_MODELS: Record<string, PriceModel> = { 'claude-haiku-5-5': 'haiku-5.5', 'claude-sonnet-5-5': 'sonnet-5.5', 'claude-sonnet-5-6': 'sonnet-5.5' };   // 5.6 단가 = 5.5 와 같다(공식 가격표 2026-12-22)

async function runH55(c: Captured, effort: Effort, expectJson: boolean | 'array', thinking?: 'disabled', opt: { timeoutMs?: number; cacheSystem?: boolean; model?: string; tag?: unknown } = {}) {
    const t0 = Date.now();
    const model = opt.model && ADHOC_MODELS[opt.model] ? opt.model : 'claude-haiku-5-5';
    const key = (process.env.ANTHROPIC_API_KEY_CREDITS || '').trim();
    if (!key) return { ok: false as const, ms: 0, error: 'no-key' };
    const shed = await experimentShed();
    if (shed) return { ok: false as const, ms: 0, error: shed };
    try {
        const body = shapeH55Body(model, {
            system: c.system, userPrompt: c.userPrompt, maxTokens: c.maxTokens,
            jsonPrefill: !!(c.jsonPrefill || expectJson), jsonArray: expectJson === 'array', effort, thinking,
        });
        // 프롬프트 캐시 시험: system 을 블록 배열로 보내고 cache_control 을 붙인다(512토큰 이상 공통 머리말일 때만 의미가 있다)
        if (opt.cacheSystem) (body as any).system = [{ type: 'text', text: (body as any).system, cache_control: { type: 'ephemeral' } }];
        const r = await defaultCallAnthropic({ body, timeoutMs: Math.min(58_000, Math.max(5_000, opt.timeoutMs || 45_000)) }, key);
        const p = r.parsed;
        // 시험 호출도 크레딧을 쓴다 — 월 원장에 넣어 페이싱 조절기가 실제 지출을 보게 한다(2026-10-11: 이전엔 비교 호출이 원장 밖이었다)
        const spent = costOf(p.usage, ADHOC_MODELS[model]);
        if (spent > 0) { try { await upstashStore.incrByFloat(LLM_KEYS.cost((await currentCycle(upstashStore, Date.now())).id), spent, 45 * 24 * 3600); } catch { /* 원장 기록 실패는 비교에 영향 없음 */ } }
        await recordTestSpend(opt.tag, spent, model);   // 시험 호출 표식(lib/ai/llmTestSpend) — 호출 기록 밖 지출을 귀속시킨다
        return {
            ok: true as const, ms: Date.now() - t0, text: p.text, usage: p.usage, costUsd: costOf(p.usage, ADHOC_MODELS[model]), model,
            stop: p.stopReason, refusal: p.stopReason === 'refusal' ? (p.refusalCategory || 'refusal') : null, thinking: p.hadThinking,
        };
    } catch (e: any) {
        const re = e instanceof LadderRungError ? e : null;
        return { ok: false as const, ms: Date.now() - t0, error: re ? `${re.kind}: ${re.detail.slice(0, 160)}` : String(e?.message || e).slice(0, 160) };
    }
}

export async function POST(req: NextRequest) {
    if (!adminAuthorized(req.headers)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    // 리허설용 원본 통과: 로컬에서 «진짜 runLadder» 를 돌릴 때 ① 호출만 서버(크레딧 키가 있는 곳)로 보낸다 — 사다리가 만든 요청 본문 그대로.
    //   모델은 허용 목록(haiku-5-5 · sonnet-5-5)만 — 그 밖은 haiku-5-5 로 바꾼다. 오류는 사다리가 쓰는 분류(kind·closeSec)로 돌려준다. 시험 호출도 월 원장에 센다.
    if (body.raw && typeof body.raw === 'object' && body.raw.body && typeof body.raw.body === 'object') {
        const key = (process.env.ANTHROPIC_API_KEY_CREDITS || '').trim();
        if (!key) return NextResponse.json({ ok: false, kind: 'no-key', closeSec: 0, detail: 'no key' });
        const shed = await experimentShed();
        if (shed) return NextResponse.json({ ok: false, kind: 'credit', closeSec: 0, detail: shed }, { status: 429 });
        const t0 = Date.now();
        try {
            // 모델: 요청 본문이 고른 모델이 허용 목록(Haiku 5.5·Sonnet 5.5)에 있으면 그대로, 아니면 Haiku 5.5 — 리허설이 사다리의 Sonnet 단까지 같은 본문으로 돌 수 있게(2026-10-11)
            const wanted = String((body.raw.body as Record<string, unknown>).model || '');
            const model = ADHOC_MODELS[wanted] ? wanted : 'claude-haiku-5-5';
            const rb = { ...(body.raw.body as Record<string, unknown>), model };
            const r = await defaultCallAnthropic({ body: rb, timeoutMs: Math.min(58_000, Math.max(5_000, Number(body.raw.timeoutMs) || 30_000)) }, key);
            const spent = costOf(r.parsed.usage, ADHOC_MODELS[model]);
            if (spent > 0) { try { await upstashStore.incrByFloat(LLM_KEYS.cost((await currentCycle(upstashStore, Date.now())).id), spent, 45 * 24 * 3600); } catch { /* 원장 기록 실패는 호출에 영향 없음 */ } }
            await recordTestSpend(body.tag, spent, model);   // 시험 호출 표식 — body.tag(없으면 untagged)
            return NextResponse.json({ ok: true, raw: true, ms: Date.now() - t0, parsed: r.parsed });
        } catch (e: any) {
            const re = e instanceof LadderRungError ? e : null;
            return NextResponse.json({ ok: false, ms: Date.now() - t0, kind: re?.kind ?? 'network', closeSec: re?.closeSec ?? 0, detail: String(re?.detail ?? e?.message ?? e).slice(0, 200) });
        }
    }
    // 정보용 단발 비교(예: 종목 뉴스 번역 — 이번 회차에 사다리를 켜지 않는 경로): 호출자가 준 system·user 를 Haiku 5.5 로만 돌려 돌려준다.
    //   현행 쪽 결과는 호출자가 이미 가지고 있다(운영 캐시). 입력은 운영의 실제 재료여야 한다.
    if (body.adhoc && typeof body.adhoc.system === 'string' && typeof body.adhoc.userPrompt === 'string') {
        const a = body.adhoc;
        const c: Captured = {
            t: Date.now(), purpose: 'adhoc', system: String(a.system).includes('<finance_terms>') ? a.system : financeTermsRule() + a.system, userPrompt: a.userPrompt, maxTokens: Math.min(12_000, Number(a.maxTokens) || 2000),
            temperature: null, jsonPrefill: false, locale: 'multi', expectJson: a.expectJson !== false,
        };
        // [2026-11-07] OpenAI 후보 비교(QUALITY.md): adhoc.model 이 OpenAI 단가표(lib/ai/openaiTier.OA_PRICES)에 있으면 같은 system·user 를 Responses API 로.
        //   비용은 OpenAI 원장(llm:oa:cost:{달})에 센다 — Anthropic 원장·시험 표식과 섞지 않는다. 월 연성 상한을 넘으면 부르지 않는다.
        if (isOaModel(a.model)) {
            const oaKey = openaiKeyFromEnv();
            if (!oaKey) return NextResponse.json({ ok: true, adhoc: true, h55: { ok: false, ms: 0, error: 'no-openai-key' } });
            // 원장을 못 읽거나 못 쓰면(저장소 장애) 시험 호출을 하지 않는다 — INCRBYFLOAT 0 이 «읽기 + 쓰기 가능» 확인을 한 번에 한다
            const spentRaw = await upstashStore.incrByFloat(OA_KEYS.cost(oaMonthId(Date.now())), 0, 70 * 24 * 3600);
            if (spentRaw == null) return NextResponse.json({ ok: true, adhoc: true, h55: { ok: false, ms: 0, error: 'oa-ledger-unavailable' } });
            const spentNow = spentRaw;
            if (spentNow >= oaMonthlyCapUsd()) return NextResponse.json({ ok: true, adhoc: true, h55: { ok: false, ms: 0, error: `oa-cap ${spentNow.toFixed(2)}` } });
            const oaEffort = a.oaEffort === 'low' || a.oaEffort === 'medium' ? a.oaEffort : 'none';
            const t0 = Date.now();
            // json: 배열 요청은 배열 지시 그대로(c.expectJson 은 예전 Haiku 경로를 위해 boolean 으로 접혀 있다)
            try {
                const p = await defaultCallOpenAI({
                    model: a.model, system: c.system, userPrompt: c.userPrompt, maxTokens: c.maxTokens,
                    json: a.expectJson === 'array' ? 'array' : a.expectJson !== false, effort: oaEffort, timeoutMs: Math.min(280_000, Math.max(5_000, Number(a.timeoutMs) || 45_000)),
                }, oaKey);
                const spent = oaCost(p.usage, a.model);
                // 달은 응답 시점 기준(사다리와 같다). 기록 실패(또는 늦은 성공)는 응답에 표시하고 크게 남긴다
                let ledgerMissed = false;
                if (spent > 0) {
                    const k = OA_KEYS.cost(oaMonthId(Date.now()));
                    // 다시 시도하지 않는다 — 시간 초과된 첫 요청이 늦게 성공하면 두 번 센다
                    const v = await upstashStore.incrByFloat(k, spent, 70 * 24 * 3600).catch(() => null);
                    if (v == null) { ledgerMissed = true; console.error(`[ai-ab] OpenAI 원장 기록 실패 — ${k} +$${spent.toFixed(5)} 누락`); }
                }
                return NextResponse.json({ ok: true, adhoc: true, h55: { ...(ledgerMissed ? { ledgerMissed: true } : {}),
                    ok: true, ms: Date.now() - t0, text: p.text, usage: p.usage, costUsd: spent, model: a.model, effort: oaEffort, reasoningTokens: p.reasoningTokens,
                    stop: p.stop === 'end' ? 'end_turn' : p.stop, refusal: p.stop === 'refusal' || p.stop === 'filtered' ? p.stop : null,
                } });
            } catch (e: any) {
                const re = e instanceof OaCallError ? e : null;
                return NextResponse.json({ ok: true, adhoc: true, h55: { ok: false, ms: Date.now() - t0, error: re ? `${re.kind}: ${re.detail.slice(0, 200)}` : String(e?.message || e).slice(0, 200) } });
            }
        }
        const effort: Effort = body.effort === 'medium' || body.effort === 'high' ? body.effort : 'low';
        const think = body.thinking === 'disabled' ? 'disabled' as const : undefined;
        // adhoc.legacy:true → 같은 입력을 현행 Bedrock Haiku 4.5(운영과 같은 global→us 프로필)로도 돌려 나란히 돌려준다(maxTokens 는 adhoc.maxTokens)
        if (a.legacy) {
            const [lg, h55] = await Promise.all([runLegacy({ ...c, jsonPrefill: false }), runH55(c, effort, c.expectJson ?? true, think, { timeoutMs: a.timeoutMs, cacheSystem: !!a.cacheSystem, model: a.model, tag: body.tag })]);
            return NextResponse.json({ ok: true, adhoc: true, effort, legacy: lg, h55 });
        }
        const h55 = await runH55(c, effort, c.expectJson ?? true, think, { timeoutMs: a.timeoutMs, cacheSystem: !!a.cacheSystem, model: a.model, tag: body.tag });
        return NextResponse.json({ ok: true, adhoc: true, effort, h55 });
    }
    const purpose = String(body.purpose || '');
    if (!TRACKED_PURPOSES.includes(purpose)) return NextResponse.json({ error: 'unknown purpose', tracked: TRACKED_PURPOSES }, { status: 400 });

    const raw = await upstashStore.lrange(LLM_KEYS.capList(purpose), 0, 29);
    const seen = new Set<string>();
    const inputs: Captured[] = [];
    for (const line of raw) {
        try {
            const c = JSON.parse(line) as Captured;
            const h = crypto.createHash('sha1').update(c.system + '\u0000' + c.userPrompt).digest('hex');
            if (seen.has(h)) continue;
            seen.add(h); inputs.push(c);
        } catch { /* skip */ }
    }
    if (body.list) {
        const byLoc: Record<string, number> = {};
        for (const c of inputs) byLoc[c.locale || '?'] = (byLoc[c.locale || '?'] || 0) + 1;
        return NextResponse.json({ ok: true, purpose, captured: inputs.length, byLocale: byLoc, newestAt: inputs[0] ? new Date(inputs[0].t).toISOString() : null });
    }

    const from = Math.max(0, Number(body.from) || 0);
    const count = Math.min(5, Math.max(1, Number(body.count) || 3));
    const effort: Effort = body.effort === 'medium' || body.effort === 'high' ? body.effort : 'low';
    const thinking = body.thinking === 'disabled' ? 'disabled' as const : undefined;
    const mtOverride = Math.min(16_000, Math.max(0, Number(body.maxTokens) || 0));
    const skipLegacy = body.skipLegacy === true;
    // models: 같은 캡처 입력을 고른 모델들로 나란히(현행·Haiku 고정 비교 대신) — 가드는 같은 잣대
    const models = Array.isArray(body.models) ? body.models.filter((m: unknown): m is string => typeof m === 'string' && !!ADHOC_MODELS[m]).slice(0, 3) : [];
    const suffix = typeof body.h55SystemSuffix === 'string' ? body.h55SystemSuffix.slice(0, 4000) : '';
    const userReplace: Array<[string, string]> = body.h55UserReplace && typeof body.h55UserReplace === 'object'
        ? Object.entries(body.h55UserReplace as Record<string, unknown>).filter(([k, v]) => k && typeof v === 'string').slice(0, 50) as Array<[string, string]> : [];
    const applyReplace = (t: string) => userReplace.reduce((acc, [from, to]) => acc.split(from).join(to), t);
    const started = Date.now();
    const results: any[] = [];
    let i = from;
    for (; i < Math.min(inputs.length, from + count); i++) {
        if (Date.now() - started > (models.length ? 200_000 : 38_000)) break;
        const c = mtOverride ? { ...inputs[i], maxTokens: mtOverride } : inputs[i];
        // JSON 기대 여부 — 캡처에 표지가 없으면 프리필·프롬프트로 추정
        const expectJson: boolean | 'array' = c.expectJson ?? (purpose === 'NewsDigest' ? 'array' : (c.jsonPrefill || /\bJSON\b/.test(c.userPrompt + c.system)));
        if (models.length) {
            const runs = await Promise.all(models.map((model: string) => runH55({ ...c, system: suffix ? c.system + '\n\n' + suffix : c.system }, effort, expectJson, thinking, { model, tag: body.tag, timeoutMs: 58_000 })));
            results.push({ i, locale: c.locale, capturedAt: new Date(c.t).toISOString(), promptChars: c.system.length + c.userPrompt.length, userPrompt: c.userPrompt,
                runs: Object.fromEntries(models.map((model: string, k: number) => {
                    const r = runs[k];
                    return [model, { ...r, gate: r.ok ? evaluateOutput({ purpose, locale: c.locale, text: r.text, source: c.userPrompt, expectJson, truncated: r.stop === 'max_tokens', refusal: !!r.refusal }) : null }];
                })) });
            continue;
        }
        const [lg, hn] = await Promise.all([
            skipLegacy ? Promise.resolve({ ok: false as const, ms: 0, error: 'skipped' }) : purpose === 'TickerNews' ? runNova(c) : runLegacy(c),
            runH55({ ...c, system: suffix ? c.system + '\n\n' + suffix : c.system, userPrompt: userReplace.length ? applyReplace(c.userPrompt) : c.userPrompt }, effort, expectJson, thinking, { tag: body.tag }),
        ]);
        const source = c.userPrompt;
        const judge = (r: any) => (r.ok ? evaluateOutput({
            purpose, locale: c.locale, text: r.text, source, expectJson,
            truncated: r.stop === 'max_tokens', refusal: !!r.refusal,
        }) : { ok: false, reasons: [`call-failed:${r.error}`], chars: 0, jsonOk: null });
        // 종목 뉴스: 제목마다 한·일이 운영 검사(checked)를 통과했나 — 운영 라우트와 같은 함수
        const titles = purpose === 'TickerNews' ? titlesFromNewsPrompt(c.userPrompt) : [];
        const news = (r: any) => (titles.length && r.ok ? newsItemVerdicts(r.text, titles) : undefined);
        results.push({
            i, locale: c.locale, capturedAt: new Date(c.t).toISOString(), promptChars: c.system.length + c.userPrompt.length,
            userHead: c.userPrompt.slice(0, 90), maxTokens: c.maxTokens,
            legacy: { ...lg, gate: judge(lg), ...(titles.length ? { news: news(lg) } : {}) },
            h55: { ...hn, gate: judge(hn), ...(titles.length ? { news: news(hn) } : {}) },
        });
    }
    return NextResponse.json({ ok: true, purpose, captured: inputs.length, from, next: i < inputs.length ? i : null, effort, thinking: thinking ?? 'adaptive', results });
}
