// 가디언 글 — 켜면(guardian:steady:on) 순환매는 10분까지 다시 쓰지 않고, 다른 인스턴스가 만드는 중이면 겹쳐 만들지 않는다. 꺼지면 예전 그대로.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import Module from 'node:module';

const store = new Map<string, any>();
const expiry = new Map<string, number>();
let clock = 0, on = false, calls = 0;
const mock = (id: string, exports: unknown) => {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports } as Module;
};
mock('@upstash/redis', { Redis: class {
    async get(key: string) { return store.get(key) ?? null; }
    async set(key: string, value: any, opts?: { nx?: boolean; ex?: number }) {
        if (opts?.nx && store.has(key) && (expiry.get(key) ?? Infinity) > clock) return null;
        store.set(key, typeof value === 'string' && value.startsWith('{') ? JSON.parse(value) : value);
        if (opts?.ex) expiry.set(key, clock + opts.ex * 1000);
        return 'OK';
    }
} });
mock('../src/services/redisClient', { getFromCache: async (k: string) => (k === 'guardian:steady:on' && on ? 1 : null), mgetFromCache: async () => [], setInCache: async () => true });
mock('../src/lib/sessionArchive', { readSessionArchive: async () => null, saveSessionArchive: async () => false });
process.env.UPSTASH_REDIS_REST_URL = 'https://x.test'; process.env.UPSTASH_REDIS_REST_TOKEN = 't'; process.env.ANTHROPIC_API_KEY_CREDITS = 'k';
const { IntelligenceNode: N, _rotationCompareHooks: H, _resetInsightStateForTest, _setMarketClockForTest, _setModelCallerForTest } =
    require('../src/services/guardian/intelligenceNode') as typeof import('../src/services/guardian/intelligenceNode');
const { contextFromCore } = require('../scripts/rotation-v3-compare.cjs');
const POST = JSON.parse(readFileSync('tests/fixtures/rotation-v3/POST.json', 'utf8'));
const src = readFileSync('tests/rotationV3.test.ts', 'utf8');
const good = (l: string) => new RegExp(`\\n    ${l}: '((?:[^'\\\\]|\\\\.)*)'`).exec(src.slice(src.indexOf('const GOOD')))![1].replace(/\\'/g, "'");
const GOOD = { ko: good('ko'), en: good('en'), ja: good('ja') };

for (const rollback of [false, true]) test(`순환매 글: ${rollback ? '재사용 해제' : '근거 갱신'} 시 꺼짐 = 2분마다, 켜짐 = 10분까지 유지·겹침 없음`, async () => {
    const old = process.env.GUARDIAN_REUSE_OFF;
    if (rollback) process.env.GUARDIAN_REUSE_OFF = '1';
    else delete process.env.GUARDIAN_REUSE_OFF;
    store.clear(); expiry.clear(); on = false; _resetInsightStateForTest();
    const t0 = Date.parse(POST.timestamp), real = Date.now;
    Date.now = () => clock;
    _setMarketClockForTest(() => new Date(clock));
    _setModelCallerForTest((async () => { calls++; return { text: JSON.stringify(GOOD), model: 'm', usedFallback: false, elapsedMs: 0 }; }) as any);
    const run = async (at: number, changed = false) => {
        clock = at;
        const before = calls;
        const ctx = H.rotationCurrent(contextFromCore(POST, 'ko'), t0);
        if (!rollback && changed) ctx.dxy = at === t0 + 3 * min ? 100 : 101;
        const text = await N.generateRotationInsight(ctx);
        return [text.slice(0, 12), calls - before] as const;
    };
    const min = 60_000;
    try {
        const [first, n0] = await run(t0);
        assert.equal(n0, 1); assert.ok(first.startsWith('10/23'), first);
        if (!rollback) {
            _resetInsightStateForTest();
            assert.deepEqual(await run(t0 + 3 * min), [first, 0], '같은 근거면 콜드 스타트도 재사용');
        }
        assert.equal((await run(t0 + 3 * min, true))[1], 1, '꺼짐: 3분 뒤 다시 쓴다');
        on = true;
        assert.deepEqual(await run(t0 + 7 * min), [first, 0], '켜짐: 4분 된 글을 그대로 쓴다');
        // 다른 인스턴스(메모리 없음)도 같은 저장본
        _resetInsightStateForTest(); _setMarketClockForTest(() => new Date(clock)); _setModelCallerForTest((async () => { calls++; return { text: JSON.stringify(GOOD), model: 'm', usedFallback: false, elapsedMs: 0 }; }) as any);
        assert.deepEqual(await run(t0 + 8 * min), [first, 0]);
        // 10분이 지났는데 다른 인스턴스가 만드는 중 → 지금 글을 보여 주고 겹쳐 만들지 않는다
        store.set('guardian:gen:claim:rotation', 1); expiry.set('guardian:gen:claim:rotation', t0 + 15 * min);
        assert.deepEqual(await run(t0 + 14 * min), [first, 0]);
        // 그쪽이 끝내 못 만들었으면(잠금 만료) 이쪽이 만든다
        assert.deepEqual(await run(t0 + 16 * min), [first, 1]);
        // 쓸 글이 없고 잠금만 있으면 기다렸다가 직접 만든다 — 빈칸을 남기지 않는다
        for (const k of [...store.keys()]) if (k.startsWith('guardian:gemini')) store.delete(k);
        _resetInsightStateForTest(); _setMarketClockForTest(() => new Date(clock)); _setModelCallerForTest((async () => { calls++; return { text: JSON.stringify(GOOD), model: 'm', usedFallback: false, elapsedMs: 0 }; }) as any);
        expiry.set('guardian:gen:claim:rotation', t0 + 30 * min);
        assert.deepEqual(await run(t0 + 17 * min), [first, 1]);
    } finally {
        if (old === undefined) delete process.env.GUARDIAN_REUSE_OFF; else process.env.GUARDIAN_REUSE_OFF = old;
        Date.now = real; _setMarketClockForTest(null); _setModelCallerForTest(null); }
});

test('동시 요청의 3언어 생성 실패 후 같은 언어 복구도 한 번만 실행', async () => {
    store.clear(); expiry.clear(); on = false; _resetInsightStateForTest();
    const real = Date.now;
    Date.now = () => clock;
    clock = Date.parse(POST.timestamp);
    _setMarketClockForTest(() => new Date(clock));
    const labels: string[] = [];
    _setModelCallerForTest(async args => {
        labels.push(args.label ?? '');
        await new Promise(resolve => setImmediate(resolve));
        throw Error('offline failure');
    });
    try {
        const run = () => N.generateRotationInsight(H.rotationCurrent(contextFromCore(POST, 'ko'), clock));
        const [first, second] = await Promise.all([run(), run()]);
        assert.equal(first, second);
        assert.deepEqual(labels, ['Guardian/ROTATION_TRI', 'Guardian/ROTATION_ko']);
    } finally {
        Date.now = real; _setMarketClockForTest(null); _setModelCallerForTest(null);
    }
});
