// Offline. The real ladder, HTTP adapters and feature catch blocks use memory fixtures.
import assert from 'node:assert/strict';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { bedrockFallbackAllowed } from '@/lib/ai/bedrockPolicy';
import { memoryStore, upstashStore } from '@/lib/ai/llmStore';
import { defaultCallBedrock55, LADDER_PURPOSES, LLM_KEYS, purposeOfLabel, runLadder, _resetLadderStateForTest } from '@/lib/ai/llmLadder';
import { FreshTierSkipped, withFreshTier } from '@/lib/ai/freshTier';
import { buildTacticalPrompt } from '@/lib/ai/tacticalPrompt';
import { OA_KEYS, oaCost, oaMonthId, oaMonthlyCapUsd } from '@/lib/ai/openaiTier';
import { tickerNewsGate } from '@/lib/ai/tickerNewsGuard';
import { callBedrock } from '@/services/bedrockClient';

const haiku = 'claude-haiku-5-5';
const luna = 'gpt-6-luna';
const terra = 'gpt-6.1-terra';
const modelsByPurpose: Record<string, string[]> = {
    UC: [luna, haiku],
    Guardian: [haiku, luna],
    FuturesShock: [haiku, luna],
    DeepAnalysis: ['claude-sonnet-5-5', haiku, luna],
    MorningBriefing: [haiku, 'gpt-5.4-mini'],
    CrossSector: [haiku, 'gpt-6.1-sol'],
    WatchlistLine: [haiku, terra],
    TodayPicks: [haiku, terra],
    FlowAI: [haiku, luna],
    GuardianTranslate: [haiku, luna],
    NewsDigest: [haiku, luna],
    UCTranslate: [haiku, luna],
    SectorHeadlines: [haiku, luna],
    EarningsBrief: [haiku, luna],
    IntelAnalysis: [haiku, luna],
    IntelSnapshot: [haiku, luna],
    TickerNews: [haiku, luna],
    TodaySummaryEcon: [haiku, luna],
    WIM: [haiku, luna],
    Disclosures: [haiku, luna],
    IntelAnalysisLegacy: [haiku, luna],
    ContentCenter: [haiku, luna],
    Reddit: [haiku, luna],
    'trade-xray': [haiku, luna],
    'SpaceX-Content-Gen': [haiku, luna],
    VideoInsights: [haiku, luna],
    'mkt-generate': [haiku, luna],
    'mkt-generate-repair': [haiku, luna],
    'mkt-x-reply': [haiku, luna],
    'MktV2-SpaceX-Translate': [haiku, luna],
    'MktV2-Event': [haiku, luna],
    'MktV2-Spotlight': [haiku, luna],
    ContentEngine: [haiku, luna],
};
const purposes = Object.keys(modelsByPurpose);
const modelCalls: string[] = [];
const failedModels = new Set<string>();
const freshOnly = new Set(['TodayPicks', 'TodaySummaryEcon', 'WatchlistLine']);
const originalStore = { ...upstashStore };
const originalFetch = globalThis.fetch;
const originalSend = BedrockRuntimeClient.prototype.send;
let awsCalls = 0;
let bedrockRungs = 0;
let legacyCalls = 0;
let httpCalls: string[];
let failOpenAI: boolean;
let failAnthropic: boolean;
let oaText: string;
let store: ReturnType<typeof memoryStore>;

function reset() {
    _resetLadderStateForTest();
    store = memoryStore();
    Object.assign(upstashStore, store);
    httpCalls = [];
    modelCalls.length = 0;
    failedModels.clear();
    failOpenAI = false;
    failAnthropic = true;
    oaText = '{"ok":true}';
}

async function forbiddenAWS(): Promise<never> {
    awsCalls++;
    throw new Error('unexpected AWS model request');
}
async function forbiddenLegacy(): Promise<never> {
    legacyCalls++;
    throw new Error('unexpected legacy callback');
}
const offlineFetch: typeof fetch = async (url, init) => {
    const { hostname, pathname } = new URL(String(url));
    if (pathname === '/api/live/options/structure') return Response.json({ underlyingPrice: 100, gex: { callWall: 110 } });
    if (hostname.endsWith('.amazonaws.com')) return forbiddenAWS();
    const { model } = JSON.parse(init!.body as string);
    modelCalls.push(model);
    if (hostname === 'api.anthropic.com') {
        httpCalls.push('anthropic');
        return failAnthropic || failedModels.has(model) ? new Response('', { status: 500 })
            : Response.json({ content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn' });
    }
    assert.equal(hostname, 'api.openai.com');
    assert.equal(pathname, '/v1/responses');
    httpCalls.push('openai');
    if (Array.isArray(JSON.parse(init!.body as string).input)) throw new Error('unexpected prompt');
    return failOpenAI || failedModels.has(model) ? new Response('', { status: 500 }) : Response.json({ output_text: oaText, usage: { output_tokens: 10 } });
};

async function main() {
    // No real credentials, SDK transports or Redis clients are used.
    process.env.ANTHROPIC_API_KEY_CREDITS = process.env.OPENAI_API_KEY = 'fixture';
    process.env.AWS_ACCESS_KEY_ID = process.env.AWS_SECRET_ACCESS_KEY = 'fixture';
    delete process.env.AI_OPENAI_OFF;
    delete process.env.AI_LADDER_OFF;
    delete process.env.OPS_ALERT_FORCE;
    delete process.env.VERCEL_ENV;
    globalThis.fetch = offlineFetch;
    BedrockRuntimeClient.prototype.send = forbiddenAWS as typeof originalSend;
    assert.deepEqual(Object.keys(LADDER_PURPOSES).sort(), [...purposes].sort());
    const cases = purposes.map(purpose => ({ purpose, models: modelsByPurpose[purpose], userPrompt: 'fixture' }));
    const tactical = buildTacticalPrompt({ rlsiScore: 60, nasdaqChange: 2.6, vix: 18, session: 'REG' }, 'ko');
    cases.push({ purpose: 'Guardian', models: [terra, haiku], userPrompt: tactical });
    for (const { purpose, models, userPrompt } of cases) {
        const request = { purpose, system: 'fixture', userPrompt, expectJson: true, maxTokens: 80 };
        const invoke = () => runLadder(request, forbiddenLegacy, { callBedrock55: async () => {
            bedrockRungs++;
            throw new Error('unexpected Bedrock rung');
        } });
        const call = () => freshOnly.has(purpose) ? withFreshTier(invoke) : invoke();
        for (const [i, model] of models.entries()) {
            reset();
            failAnthropic = false;
            for (const preceding of models.slice(0, i)) failedModels.add(preceding);
            const result = await call();
            assert.deepEqual(modelCalls, models.slice(0, i + 1), purpose);
            if (model.startsWith('gpt-')) {
                assert.equal(result.provider, 'oa', purpose);
                assert.ok([...store.data.keys()].some(k => k.startsWith('llm:oa:cost:')), purpose);
            }
        }

        reset();
        failOpenAI = true;
        await assert.rejects(call, freshOnly.has(purpose) ? FreshTierSkipped : /AI providers unavailable/, purpose);
        assert.deepEqual(modelCalls, models, purpose);
        assert.equal(bedrockRungs, 0, purpose);
        assert.equal(awsCalls, 0, purpose);
        assert.equal(legacyCalls, 0, purpose);
    }

    reset();
    const now = Date.UTC(2026, 11, 1);
    const monthKey = OA_KEYS.cost(oaMonthId(now));
    const translateNews = () => runLadder({
        purpose: 'TickerNews', system: 'fixture', userPrompt: 'fixture', maxTokens: 80, expectJson: true,
        validate: tickerNewsGate(['Example headline']),
    }, forbiddenLegacy, { now: () => now });
    oaText = '{"items":[]}';
    await assert.rejects(translateNews, /AI providers unavailable/);
    assert.deepEqual(modelCalls, [haiku, luna]);
    assert.equal(Number(await store.get(monthKey)), oaCost({ output: 10 }, luna));
    reset();
    store.data.set(monthKey, String(oaMonthlyCapUsd()));
    await assert.rejects(translateNews, /AI providers unavailable/);
    assert.deepEqual(modelCalls, [haiku]);

    reset();
    oaText = '["one","two","three"]';
    const video = await callBedrock({ label: 'VideoInsights', system: 'fixture', userPrompt: 'fixture', jsonPrefill: true, expectJson: 'array' });
    assert.deepEqual(JSON.parse(video.text), ['one', 'two', 'three']);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);

    for (const [label, purpose] of Object.entries({
        'Guardian/TACTICAL_ko': 'Guardian', 'Translate/gamma/ko->ja': 'GuardianTranslate', 'Snapshot/News': 'IntelSnapshot',
        'IntelAI': 'IntelAnalysis', 'NewsDigest-Batch5': 'NewsDigest', 'CrossSectorBrief': 'CrossSector',
        'ContentCenter-blog': 'ContentCenter', 'Reddit-r/options': 'Reddit', 'ContentEngine-en': 'ContentEngine',
        'MktV2-Event-ABC': 'MktV2-Event', 'MktV2-Spotlight-XYZ': 'MktV2-Spotlight',
    })) assert.equal(purposeOfLabel(label), purpose);

    for (const value of [null, '1', '', 'false', '00', ' 0', 'failure']) {
        reset();
        if (value !== null) store.data.set('bedrock:off', value);
        if (value === 'failure') {
            const read = store.get;
            upstashStore.get = key => key === 'bedrock:off' ? Promise.reject(new Error('offline')) : read(key);
        }
        assert.equal(await bedrockFallbackAllowed(), false);
        failOpenAI = true;
        const args = { label: 'FlowAI', system: 'fixture', userPrompt: 'fixture' };
        await assert.rejects(callBedrock(args), /AI providers unavailable/);
        await assert.rejects(callBedrock({ ...args, label: 'UnknownPurpose' }), /AI providers unavailable/);
        assert.equal(awsCalls, 0);
    }
    reset();
    store.data.set(LLM_KEYS.off, '*');
    await assert.rejects(callBedrock({ label: 'FlowAI', system: '', userPrompt: '' }), /AI providers unavailable/);
    assert.deepEqual(httpCalls, []);
    store.data.set('bedrock:off', '0');
    assert.ok(await bedrockFallbackAllowed());
    const emergency = await runLadder({ purpose: 'TickerNews', system: '', userPrompt: '', maxTokens: 50 },
        async () => ({ text: 'translated', model: 'mock-nova' }));
    assert.equal(emergency.provider, 'legacy');
    await assert.rejects(withFreshTier(() => runLadder({ purpose: 'TickerNews', system: '', userPrompt: '', maxTokens: 50 }, forbiddenLegacy)), FreshTierSkipped);

    reset();
    for (const variant of ['invoke', 'mantle'] as const) {
        await assert.rejects(defaultCallBedrock55(variant, { body: {}, timeoutMs: 100 }), /Bedrock disabled/);
    }
    delete process.env.CRON_SECRET;
    const { POST } = await import('@/app/api/admin/ai-ab/route');
    const { NextRequest } = await import('next/server');
    const ab = async (body: object) => (await POST(new NextRequest('https://fixture.invalid/api/admin/ai-ab', {
        method: 'POST', body: JSON.stringify(body),
    }))).json();
    failAnthropic = false;
    for (const purpose of ['TickerNews', 'MorningBriefing']) {
        await store.lpushTrim(LLM_KEYS.capList(purpose), JSON.stringify({ purpose, t: Date.now(), system: 'fixture', userPrompt: 'fixture', maxTokens: 80 }), 10, 60);
        const pair = (await ab({ purpose })).results[0];
        assert.equal(pair.legacy.error, 'skipped');
        assert.equal(pair.h55.ok, true);
    }
    assert.equal((await ab({ adhoc: { system: 'fixture', userPrompt: 'fixture', legacy: true } })).legacy.error, 'skipped');

    const cache = new Map<string, unknown>();
    const redis = require('@/services/redisClient');
    redis.getFromCache = async (key: string) => cache.get(key) ?? null;
    redis.setInCache = async (key: string, value: unknown) => cache.set(key, value);
    redis.deleteFromCache = async (key: string) => cache.delete(key);
    const { serveSWR, invokeJSON } = await import('@/app/api/undercurrent/shared');
    for (const purpose of ['WIM', 'UC']) {
        for (const prior of [null, { title: 'previous', generatedAt: 1 }]) {
            reset();
            failOpenAI = true;
            cache.set(purpose, prior);
            const result = await serveSWR({ key: purpose, freshSec: 30, refresh: true,
                generate: () => invokeJSON('fixture', 'fixture', 80, { purpose }) });
            if (prior) {
                assert.equal(result?.body.title, prior.title);
                assert.equal(result?.stale, true);
                assert.equal(result?.error, true);
            } else assert.equal(result, null);
            assert.equal(cache.get(purpose), prior);
            assert.deepEqual(modelCalls, modelsByPurpose[purpose], purpose);
        }
    }
    reset();
    failOpenAI = true;
    require('@/services/massiveClient').fetchMassive = async () => ({ results: [
        { filing_date: '2026-11-30', primary_category: 'Other Events', supporting_text: 'Original filing text.' },
    ] });
    const { getTickerDisclosures } = await import('@/services/disclosures');
    const filing = await getTickerDisclosures('ABC');
    assert.equal(filing.events[0].summary.en, 'Original filing text.');
    assert.ok(filing.events[0].summary.ko && filing.events[0].summary.ja);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);

    redis.mgetFromCache = async (keys: string[]) => keys.map(key => cache.get(key) ?? null);
    const draftInputs = { email: 'fixture', mode: 'ticker', ticker: 'ABC', platform: 'medium', postTitle: 'fixture' };
    const contentRoute = await import('@/app/api/admin/content-gen/route');
    const redditRoute = await import('@/app/api/admin/reddit-comment/route');
    for (const route of [contentRoute, redditRoute]) {
        reset();
        failOpenAI = true;
        const response = await route.POST(new NextRequest('https://fixture.invalid', {
            method: 'POST', body: JSON.stringify(draftInputs),
        }));
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), { error: 'AI providers unavailable' });
        assert.deepEqual(httpCalls, ['anthropic', 'openai']);
    }

    reset();
    failOpenAI = true;
    require('@/lib/trade/auth').requireTradeAdmin = async () => ({});
    require('@/lib/trade/executor').callToss = async () => ({ status: 200, data: { result: { items: [{ symbol: 'ABC', lastPrice: 100 }] } } });
    const fusion = require('@/lib/trade/fusion');
    fusion.getXsReport = async () => null;
    fusion.getUnifiedMetrics = async () => null;
    fusion.getXsRow = async () => ({ score: null });
    const xray = await (await (await import('@/app/api/admin/trade/xray/route')).GET()).json();
    assert.equal(xray.rows[0].symbol, 'ABC');
    assert.equal(xray.ai, null);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);

    reset();
    failOpenAI = true;
    const spaceNews = await (await import('@/lib/marketing-v2/core/data')).fetchSpaceXNews();
    assert.ok(spaceNews.en);
    assert.equal(spaceNews.ko, spaceNews.en);
    assert.equal(spaceNews.ja, spaceNews.en);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);

    // Existing public service outputs, through their actual error handlers.
    reset();
    failOpenAI = true;
    const { generateDrafts } = await import('@/lib/marketing-console/generate');
    assert.deepEqual((await generateDrafts('ABC', 'event')).drafts, []);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);
    reset();
    failOpenAI = true;
    const { draftReply } = await import('@/lib/marketing-console/xApi');
    const reply = await draftReply({ ticker: 'ABC', text: 'fixture' } as Parameters<typeof draftReply>[0], 'en');
    assert.equal(reply.draft, '');
    assert.equal(reply.grounded, false);
    assert.deepEqual(httpCalls, ['anthropic', 'openai']);

    reset();
    failOpenAI = true;
    const { generateAIEducation } = await import('@/lib/marketing/aiContentEngine');
    const education = await generateAIEducation();
    for (const lang of ['ko', 'en', 'ja'] as const) {
        assert.ok(education[lang].text);
        assert.equal(education[lang].platformText?.twitter, '');
    }
    assert.equal(httpCalls.filter(p => p === 'openai').length, 3);
    assert.equal(legacyCalls, 0);
    assert.equal(awsCalls, 0);
    console.log(`${purposes.length} purposes passed; Bedrock SDK/HTTP = 0; forbidden legacy callbacks = 0`);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
    Object.assign(upstashStore, originalStore);
    BedrockRuntimeClient.prototype.send = originalSend;
    globalThis.fetch = originalFetch;
});
