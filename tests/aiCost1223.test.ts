import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inputDigest, singleFlight, sharePublication } from '@/lib/ai/generation';
import { SHARED_INSTRUCTIONS } from '@/lib/ai/guardianPrompt';
import { cacheAnalysisPrefix, shapeH55Body } from '@/lib/ai/llmRequest';
import { buildTacticalPrompt } from '@/lib/ai/tacticalPrompt';
import { guardianNumsFromAiContext } from '@/lib/ai/guardianNumbers';
import { _rotationCompareHooks as H } from '@/services/guardian/intelligenceNode';
const { contextFromCore } = require('../scripts/rotation-v3-compare.cjs');

const fixture = (name: string) => JSON.parse(readFileSync('tests/fixtures/' + name + '.json', 'utf8'));
type Language = 'ko' | 'en' | 'ja' | 'multi';
test('common instructions preserve every locale, variant, fact and routing marker', () => {
    const before = process.env.GUARDIAN_COMPACT;
    try {
        for (const sample of ['PRE', 'REG', 'POST', 'a', 'b'] as const) {
            const variant = sample === 'a' || sample === 'b' ? sample : null;
            const data = fixture(variant ? 'tactical-story/post-1030' : 'rotation-v3/' + sample);
            const ctx = variant ? data.context : H.rotationCurrent(contextFromCore(data, 'ko'), Date.parse(data.timestamp));
            const build = (l: Language) => variant ? buildTacticalPrompt(ctx, l, variant) : H.rotationPromptFor(ctx, l);
            const merged = build('multi').slice(SHARED_INSTRUCTIONS.length + 1);
            (['ko', 'en', 'ja'] as const).forEach((l, i) => {
                assert.equal(merged.replace(/⟦ko: ([\s\S]*?) \| en: ([\s\S]*?) \| ja: ([\s\S]*?)⟧/g,
                    (_, ko, en, ja) => [ko, en, ja][i]), build(l));
            });
            const render = () => H.triPrompt(variant ? 'reality' : 'rotation', guardianNumsFromAiContext(ctx), build);
            delete process.env.GUARDIAN_COMPACT;
            const old = render();
            process.env.GUARDIAN_COMPACT = '1';
            const compact = render();
            assert.ok(compact.length < old.length);
            assert.equal((compact.match(/^AS_OF: /gm) || []).length, 1);
            assert.equal((compact.match(/INSTRUCTIONS ===/g) || []).length, 3);
            assert.equal(compact.includes('Write a SIGNUM Tactical Insight'), !!variant);
            const body: any = shapeH55Body('fixture', { system: 'rules', userPrompt: compact, maxTokens: 100 });
            cacheAnalysisPrefix(body, 'Guardian', compact);
            const [prefix, facts] = body.messages[0].content;
            assert.equal(prefix.text + facts.text, compact);
            assert.equal(prefix.cache_control.type, 'ephemeral');
            assert.ok(!prefix.text.includes('AS_OF:') && !facts.cache_control);
            console.log(sample, old.length, compact.length, prefix.text.length);
        }
    } finally {
        if (before === undefined) delete process.env.GUARDIAN_COMPACT;
        else process.env.GUARDIAN_COMPACT = before;
    }
});

test('cache breakpoints leave unrelated requests, short prompts and all evidence unchanged', () => {
    for (const purpose of ['WatchlistLine', 'IntelAnalysis', 'UC', 'DeepAnalysis', 'Guardian']) {
        for (const system of ['short', 'a'.repeat(5000)]) {
            const body: any = { system, messages: [{ role: 'user', content: 'price' }] };
            cacheAnalysisPrefix(body, purpose, 'price');
            const cached = ['WatchlistLine', 'IntelAnalysis'].includes(purpose) && system.length > 4000;
            assert.deepEqual(body.system, cached ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system);
            assert.equal(body.messages[0].content, 'price');
        }
    }
});

test('share outstanding work only, isolate changed inputs and retry after failure', async () => {
    const run = singleFlight<number>();
    let calls = 0;
    const attempt = (price: number, warm = false) => run(inputDigest(price, warm), async () => ++calls);
    assert.deepEqual(await Promise.all([attempt(1), attempt(1), attempt(2), attempt(1, true)]), [1,1,2,3]);
    assert.equal(await attempt(1), 4);
    const fail = () => run('job', async () => { calls++; throw Error('rejected'); });
    const errors = await Promise.allSettled([fail(), fail()]);
    assert.ok(errors.every(e => e.status === 'rejected'));
    assert.equal(await run('job', async () => ++calls), 6);
});

test('cross-instance wait uses only published results and cannot release another lease', async () => {
    let owner: string | null = null, published: string | null = null, calls = 0;
    const store = {
        async set(_: string, id: string, opts: any) {
            assert.ok(opts.ex > 0 && opts.nx);
            if (owner) return null;
            owner = id;
            return 'OK';
        },
        async get() { return owner; },
        async eval(_: string, keys: string[], args: string[]) {
            if (owner === args[0]) owner = null;
        },
    };
    const read = async () => published;
    const generate = async () => { calls++; return 'generated'; };
    const first = sharePublication(store, 'job', read, async () => published = await generate());
    const second = sharePublication(store, 'job', read, generate, async () => { await first; });
    assert.deepEqual(await Promise.all([first, second]), ['generated', 'generated']);
    assert.equal(calls, 1);
    assert.equal(owner, null);
    published = null;
    await sharePublication(store, 'job', read, async () => { owner = 'successor'; return 'late'; });
    assert.equal(owner, 'successor');
    assert.equal(await sharePublication(store, 'job', read, generate, async () => {}), 'generated');
    assert.equal(await sharePublication({ ...store, set: async () => { throw Error('unavailable'); } }, 'job', read, generate), 'generated');
    assert.equal(calls, 3);
});
