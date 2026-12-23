import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { gammaPromptRule } from '@/lib/gammaModel';
import { buildBackdrop } from '@/lib/marketBackdrop';

function mock(id: string, exports: unknown) {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports } as Module;
}
const cache = new Map<string, any>();
const clock = Date.now, fetchOriginal = globalThis.fetch;
let headline = 'Federal Reserve discusses inflation and monetary policy';
const requests: any[] = [];
const text = { ko: '거래량이 증가했습니다.', ja: '出来高が増えました。', en: 'Trading volume rose.' };
mock('next/server', { NextResponse: require('next/server').NextResponse, after() {} });
mock('@/services/redisClient', {
    getFromCache: async (k: string) => structuredClone(cache.get(k) ?? null),
    setInCache: async (k: string, v: any) => cache.set(k, structuredClone(v)),
    deleteFromCache: async (k: string) => cache.delete(k),
});
mock('@/lib/ai/bedrockPolicy', { hasModelCredentials: () => true });
mock('@/services/bedrockClient', { callBedrock: async (r: any) => {
    requests.push(r);
    await new Promise(resolve => setImmediate(resolve));
    const analyses = ['NVDA', 'AMD'].map(ticker => ({ ticker, ...text }));
    return { text: JSON.stringify({ analyses, currentState: text, ticker: 'NVDA' }), model: 'fixture' };
} });
mock('@/services/aiqContextService', { aiqOff: async () => true, loadAiqFacts: async () => null });
mock('@/services/secFilingsService', { fetchBatch8K: async () => ({}), fetchSECFilings: async () => ({}), buildSECXmlBlock: () => '' });
mock('@/services/disclosures', { getTickerDisclosures: async () => ({ events: [] }) });
mock('@/services/massiveClient', { fetchMassive: async () => ({ results: [{ title: headline, description: 'Policy update' }] }) });
mock('@/lib/fmpClient', { fmpFetch: async () => [] });
mock('@/services/structureService', { peekStructureLevelsDetailed: async () => null });
mock('@/services/intrinioClient', { peekEodCloseRow: async () => null });
mock('@/services/marketBackdropLoader', {
    simInputsFrom: () => null,
    loadBackdrop: async () => buildBackdrop({ nowMs: Date.now(), nasdaq: null, dow: null, spx: null, nq: null, es: null, us10y: null }),
});
const pacing = require('@/lib/ai/creditPacing');
pacing.pacingKnobs = async () => pacing.BASELINE_KNOBS;
pacing.tickPacing = async () => ({ level: 2, mode: 'normal', knobs: { ucPrewarmTickers: 1, newsPrewarmTickers: 0 } });
const uc = require('@/app/api/undercurrent/shared');
let ratio: number | null = null;
uc.fetchMoney = async () => ({ darkPoolPct: null, oiPcr: ratio, volumePcr: null, newOiContracts: null, maxPain: null, optionsDate: '2026-12-18' });
uc.reconcileOptionMoney = async () => {};
uc.invokeJSON = async (_: string, user: string) => {
    requests.push(user);
    return { tickerRead: 'Options volume rose.', macroRead: 'The Fed discussed inflation.',
        cards: [{ plainTitle: 'Policy update', whyItMatters: 'Demand shifted.', moneyRead: 'Options volume rose.', impactNote: 'Rates held.' }] };
};
afterEach(() => {
    Date.now = clock;
    globalThis.fetch = fetchOriginal;
    requests.length = 0;
    cache.clear();
    ratio = null;
});
function post(body: any) {
    return new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) });
}
test('Intel shares the same batch and caches each validated ticker, including duplicated rows', async () => {
    const { POST } = require('@/app/api/intel/perplexity-analysis/route');
    const intel = async (price = 100) => {
        const s = { ticker: 'NVDA', price, changePct: 1 };
        return (await POST(post({ stocks: [s, s, { ...s, ticker: 'AMD' }] }))).json();
    };
    const [one, two] = await Promise.all([intel(), intel()]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].userPrompt.split(gammaPromptRule).length, 2);
    assert.match(requests[0].userPrompt, /Analyze these 2 stocks/);
    assert.equal(one.meta.total, 2);
    assert.deepEqual(one.analyses, two.analyses);
    assert.equal((await intel()).meta.cached, 2);
    assert.equal((await intel(105)).meta.fetched, 2);
    assert.equal(requests.length, 2);
});
test('Deep shares concurrent equal requests, retains separate validation and manual refresh', async () => {
    const { POST } = require('@/app/api/command/deep-analysis/route');
    globalThis.fetch = async () => Response.json({ ticker: 'NVDA', price: 100 });
    const deep = (price = 100) => POST(post({ ticker: 'NVDA', triggerReason: 'MANUAL_REFRESH', snapshot: {
        ticker: 'NVDA', price, session: 'REG', structure: { callWall: 110 }, technicals: { rsi: 45 }, volatility: { iv: 20 },
    } }));
    const [a, b] = await Promise.all([deep(), deep()]);
    assert.equal(requests.length, 1);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal((await deep(200)).status, 409);
    assert.equal(requests.length, 1);
    await deep();
    assert.equal(requests.length, 2);
});
for (const route of ['macro', 'ticker']) test('UC ' + route + ' compares evidence, sessions and completion before reuse', async () => {
    const { GET } = require('@/app/api/undercurrent/' + route + '/route');
    globalThis.fetch = async () => Response.json({});
    let now = Date.parse('2026-12-19T15:00Z');
    Date.now = () => now;
    const load = async (refresh = true) => {
        const result = await GET(new Request('http://localhost/?t=NVDA&locale=en' + (refresh ? '&refresh=1' : '')));
        const body = await result.json();
        assert.equal(result.status, 200, body.error);
        assert.equal('_inputId' in body, false);
        assert.equal(body.cards[0].whyItMatters, 'Demand shifted.');
        return body;
    };
    await load();
    await load(false);
    now += 900_000;
    await load();
    assert.equal(requests.length, 1);
    if (route === 'ticker') {
        assert.ok(!requests[0].includes('"tickerRead"'));
        ratio = 1.1;
        const real = await load();
        assert.ok(real.tickerRead);
        assert.equal(requests.length, 2);
        assert.equal(requests[1].split('"oiPcr":').length, 2);
        assert.match(requests[1], /Friday 2026-12-18/);
    }
    const before = requests.length;
    headline += ' after the meeting';
    await load();
    assert.equal(requests.length, before + 1);
    for (const value of cache.values()) if (value?.cards) value.cards[0].whyItMatters = null;
    await load();
    assert.equal(requests.length, before + 2);
    now += 86400_000;
    await load();
    assert.equal(requests.length, before + 3);
});
test('additional UC warming skips US market holidays and keeps all three languages on trading days', async () => {
    const { GET } = require('@/app/api/cron/pace-warm/route');
    globalThis.fetch = async (url) => { requests.push(String(url)); return Response.json({ _stale: false }); };
    const run = async (date: string) => {
        Date.now = () => Date.parse(date + 'T16:00Z');
        return (await GET(new Request('http://localhost/'))).json();
    };
    assert.equal((await run('2026-12-25')).prewarm, 'off');
    assert.equal(requests.length, 0);
    await run('2026-12-23');
    assert.equal(requests.length, 3);
});
