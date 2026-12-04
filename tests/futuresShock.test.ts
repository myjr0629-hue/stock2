import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildBackdrop, type MarketBackdrop } from '@/lib/marketBackdrop';
import { cardData, triggersFor, locales, recentNews, sampleOf, type Facts, type Shock } from '@/lib/futuresShock/event';
import { checkedShock } from '@/lib/futuresShock/commentary';
import { runShock, type ShockDeps } from '@/lib/futuresShock/run';
import { PUSH_STATS, pushShock, shockTarget } from '@/lib/futuresShock/push';
import { memoryStore } from '@/lib/ai/llmStore';
import { runLadder, tierOfCall, _resetLadderStateForTest } from '@/lib/ai/llmLadder';

const now = Date.parse('2026-12-04T08:46:00Z');
const iso = (at: number) => new Date(at).toISOString();
function backdrop(pct = -2.13, at = now): MarketBackdrop {
    const quote = (price: number, changePct: number) => ({ price, changePct, marketTime: iso(at), lastChangeAt: iso(at) });
    return buildBackdrop({ nowMs: at, nq: quote(27067.5, pct), es: quote(7342, -0.99),
        nasdaq: { price: 27000, changePct: 0.34, marketTime: '2026-12-03T21:00:00Z' }, dow: null, spx: null,
        us10y: { level: 5.08, chgAbs: 0.01, symbolUsed: '^TNX', marketTime: iso(at) } });
}
const facts: Facts = {
    backdrop: backdrop(), context: { fedWatch: { hike: 100, daysUntilFomcAtScrape: 5 }, fearGreed: { score: 47 } },
    news: ['Nasdaq futures drop as OpenAI reportedly struggles to meet revenue targets', 'India surprises with outsized hike',
        'Bitcoin Falls', 'Asian shares fall'].map((headline, i) => ({ id: 'fixture-' + i, headline,
            source: i === 0 ? 'WSJ (fixture)' : 'Fixture', publishedAt: iso(now - 15 * 60_000) })),
};
const detect = (...args: Parameters<typeof triggersFor>) => triggersFor(...args)[0] ?? null;
const trigger = detect(facts.backdrop, [], now)!;
const draft = {
    evidenceIds: ['fixture-0'],
    ko: { cause: '오픈AI 매출 목표 달성 우려 보도', why: '오픈AI 매출 전망 보도가 기술주 쪽 기대를 흔들었습니다.',
        read: '나스닥 선물이 더 약해 기술주에 부담이 집중된 모습입니다.', watch: '개장 직전 {{NQ_LEVEL}} 회복 여부를 봅니다.' },
    en: { cause: 'Report raises doubts about OpenAI revenue targets', why: 'Reported pressure on OpenAI revenue targets weighed on tech expectations.',
        read: 'The steeper Nasdaq decline suggests concentrated pressure on technology.', watch: 'Watch whether futures reclaim {{NQ_LEVEL}} before the open.' },
    ja: { cause: 'OpenAIの売上目標達成をめぐる懸念が浮上', why: 'OpenAIの売上見通しに関する報道がハイテク株への期待を揺さぶりました。',
        read: 'ナスダック先物の弱さはハイテク株への圧力を示唆します。', watch: '寄り付き前に{{NQ_LEVEL}}を回復できるかに注目です。' },
};
const serialize = JSON.stringify(draft);
const shock = checkedShock(facts, trigger, serialize)!;
assert.ok(shock);
assert.equal(shock.stage, 1);
assert.equal(shock.direction, 'down');
assert.deepEqual(shock.evidenceIds, ['fixture-0']);
assert.equal(detect(backdrop(-1.4), [], now), null);
assert.equal(detect(backdrop(-2.6), [], now)?.stage, 2);
assert.equal(detect(backdrop(2.13), [], now)?.direction, 'up');
const regular = Date.parse('2026-12-04T14:30:00Z');
assert.equal(detect(backdrop(-2.6, regular), [], regular), null);
const stale = backdrop();
stale.futures.nqAsOf = iso(now - 15 * 60_000 - 1);
assert.equal(sampleOf(stale, now), null); // ES remains fresh
stale.futures.nqAsOf = iso(now);
stale.futures.live = false;
assert.equal(sampleOf(stale, now), null);
assert.equal(detect(backdrop(-0.2), [{ at: now - 60 * 60_000, price: 27400 }], now)?.basis, 'window');
assert.equal(detect(backdrop(-0.2), [{ at: now - 60 * 60_000 - 1, price: 27400 }], now), null);
const roll = detect(backdrop(0.3), [{ at: now - 300_000, price: 27400 }], now)!;
assert.equal(roll.direction, 'down');
const rebound = triggersFor(backdrop(-1.8), [{ at: now - 5 * 60_000, price: 26750 }], now);
assert.deepEqual(rebound.map(e => e.direction), ['down', 'up']);
assert.equal(triggersFor(backdrop(-1.8), [{ at: now - 5 * 60_000, price: 28000 }], now)[0].stage, 2);
assert.ok(checkedShock({ ...facts, backdrop: backdrop(0.3) }, roll, serialize)?.copy.ko.what.includes('이후'));
for (const t of ['2026-12-06T23:30:00Z', '2026-12-07T05:01:00Z', '2026-11-26T15:00:00Z', '2026-11-27T18:15:00Z']) {
    const at = Date.parse(t);
    assert.ok(detect(backdrop(-2, at), [], at));
}
assert.equal(detect(backdrop(-2, Date.parse('2026-12-06T23:30Z')), [], Date.parse('2026-12-06T23:30Z'))!.session, '2026-12-07');
assert.equal(cardData(true, shock, 'ko', regular + 29 * 60000).active, true);
assert.equal(cardData(true, shock, 'ko', regular + 30 * 60000).active, false);
assert.deepEqual(recentNews([facts.news[0], { ...facts.news[1], publishedAt: iso(now - 7 * 3600_000) },
    { ...facts.news[2], publishedAt: iso(now + 1) }], now), [facts.news[0]]);
for (const bad of [
    { ...draft, evidenceIds: ['unknown'] }, { ...draft, evidenceIds: ['fixture-1'] },
    { ...draft, en: { ...draft.en, read: 'ES fell 2.13%.' } }, { ...draft, ja: { ...draft.ja, watch: '現物終値比９％です。' } },
    { ...draft, en: { ...draft.en, cause: 'Buy OpenAI now' } }, { ...draft, en: { ...draft.en, watch: 'Watch {{ES_LEVEL}} into the open.' } },
]) assert.equal(checkedShock(facts, trigger, JSON.stringify(bad)), null);
const empty = structuredClone(draft);
empty.evidenceIds = [];
for (const l of locales) empty[l].cause = empty[l].why = '';
assert.match(checkedShock({ ...facts, news: [] }, trigger, JSON.stringify(empty))!.copy.ko.why, /단일 원인.*ES -0.99%/);

async function workflow() {
    const calls = { writes: 0, generated: 0, publishes: 0, pushes: 0, samples: 0 };
    const stages = new Map<string, number>();
    let b = backdrop();
    const d: ShockDeps = { now: () => now, enabled: async () => true, backdrop: async () => b, context: async b => ({ ...facts, backdrop: b }),
        samples: async (_s, _sample, dry) => { if (!dry) calls.writes++; calls.samples++; return []; },
        reserve: async e => { calls.writes++; return (stages.get(e.direction) || 0) < e.stage; },
        publish: async e => { stages.set(e.direction, e.stage); calls.writes++; calls.publishes++; return true; },
        generate: async () => { calls.generated++; return serialize; }, push: async () => { calls.pushes++; } };
    assert.equal((await runShock({ ...d, now: () => regular })).status, 'inactive');
    assert.equal((await runShock({ ...d, enabled: async () => false })).status, 'inactive');
    assert.equal(calls.samples, 0);
    assert.equal((await runShock(d, true)).status, 'dry');
    assert.deepEqual([calls.generated, calls.writes, calls.pushes], [1, 0, 0]);
    let attempts = 0;
    const invalid = serialize.replace('technology.', 'technology at 9%.');
    assert.equal((await runShock({ ...d, generate: async () => { attempts++; return invalid; } })).status, 'rejected');
    assert.deepEqual([attempts, calls.publishes, calls.pushes], [2, 0, 0]);
    assert.equal((await runShock({ ...d, generate: async (_f, _e, _dry, retry) => retry ? serialize : invalid })).status, 'published');
    assert.equal((await runShock(d)).status, 'already-seen');
    b = backdrop(-2.6);
    assert.equal((await runShock(d)).status, 'published');
    b = backdrop(2);
    assert.equal((await runShock(d)).status, 'published');
    assert.deepEqual([calls.publishes, calls.pushes], [3, 3]);
}
async function delivery() {
    const device = { app: 'signum', platform: 'ios', locale: 'ko', tz: 'America/New_York' };
    for (const off of [null, {}, { ...device, app: 'wim' }, { ...device, notifPerm: false },
        { ...device, preferences: { enabled: false } }, { ...device, preferences: { morning: false } }])
        assert.equal(shockTarget('device', off, shock, now), null);
    const target = shockTarget('device', device, shock, now)!;
    assert.equal(target.item.quiet, true);
    assert.equal(target.item.body, shock.copy.ko.cause);
    assert.match(target.item.data.path, /app-view\/dash#futures-shock$/);
    assert.equal(shockTarget('device', { ...device, tz: 'Asia/Seoul' }, shock, now)!.item.quiet, false);
    const sent = new Set<string>(), stages = new Set<number>(), stats = new Map();
    const ledger = { smembers: async () => ['device'], mget: async () => [device],
        eval: async (lua: string, [key, eventKey]: string[], [arg]: (number | string)[]) => {
            if (lua === PUSH_STATS) {
                if (!stats.has(eventKey)) stats.set(eventKey, JSON.parse(String(arg)));
                return 1;
            }
            const stage = Number(arg);
            if (sent.has(key) || stages.has(stage) || stages.size >= 2) return 0;
            sent.add(key); stages.add(stage); return 1;
        },
        multi: () => ({ set: (k: string, v: unknown) => stats.set(k, v), exec: async () => [] }) };
    let sends = 0;
    for (const [id, stage, on] of [['a', 1, false], ['a', 1, true], ['a', 1, true], ['b', 1, true], ['c', 2, true], ['d', 2, true]] as const) {
        await pushShock(ledger as any, { ...shock, id, stage }, async () => on, async () => { sends++; return new Map([['device', 'ok']]); }, () => now);
    }
    assert.equal(sends, 2);
    assert.equal(stats.get('push:stats:shock:event:a').byLocale.ko.sent, 1);
    assert.equal(stats.get('push:stats:shock:event:c').sent, 1);
}
function rendering() {
    // Offline CSS box-model check at the requested viewport. Does not launch a browser.
    const cssFile = require('node:path').join(__dirname, '../src/app/[locale]/app-view/dash/futuresShock.module.css');
    const css = require('postcss').parse(require('node:fs').readFileSync(cssFile, 'utf8'));
    const rule = css.nodes.find((r: any) => r.selector === '.card');
    const props = Object.fromEntries(rule.nodes.map((d: any) => [d.prop, d.value]));
    assert.equal(props['box-sizing'], 'border-box');
    assert.equal(props['overflow-wrap'], 'anywhere');
    assert.equal(props['min-width'], '0');
    assert.equal(props['max-width'], '100%');
    // 히어로 안쪽(e9In padding 0 16px) 375폭 → 카드 343px · 머리 안쪽 12px 여백
    const head = css.nodes.find((r: any) => r.selector === '.head');
    const hp = Object.fromEntries(head.nodes.map((d: any) => [d.prop, d.value]));
    assert.equal(hp.padding, '9px 12px');
    require.extensions['.css'] = m => { m.exports = { blur: 'blur', preview: 'preview' }; };
    const { ShockView } = require('../src/app/[locale]/app-view/dash/FuturesShockCard');
    for (const locale of locales) {
        const render = (on: boolean, event: Shock | null, isPro: boolean, expanded = true) => renderToStaticMarkup(createElement(ShockView,
            { data: cardData(on, event, locale, now), locale, isPro, expanded, onPaywall() {}, toggle() {} }));
        assert.equal(render(false, shock, true), '');
        assert.equal(render(true, null, false), '');
        assert.match(render(true, shock, false), /aria-hidden="true" class="blur"/);
        assert.ok(render(true, shock, true).includes(shock.copy[locale].watch));
        assert.ok(!render(true, shock, true).includes('class="blur"'));
        assert.ok(!render(true, shock, true, false).includes(shock.copy[locale].watch));
    }
}
async function providerOrder() {
    _resetLadderStateForTest();
    const trail: string[] = [], store = memoryStore();
    store.data.set('bedrock:off', '0');
    const before = Array.from(store.data);
    const req = { purpose: 'FuturesShock', dryRun: true, system: 'fixture', userPrompt: 'fixture', maxTokens: 200 };
    const deps = { store, now: () => now, anthropicKey: () => 'fixture', openaiKey: () => 'fixture', hasAws: () => true,
        callAnthropic: async () => { trail.push('anthropic'); throw Error('fixture'); },
        callOpenAI: async () => { trail.push('openai'); return { text: serialize, stop: 'end_turn' as const, usage: { input: 10, output: 10 } }; },
        callBedrock55: async () => { trail.push('aws'); throw Error('unreachable'); }, log() {} };
    const legacy = async () => { trail.push('legacy'); throw Error('unreachable'); };
    assert.equal(tierOfCall(req.purpose), 'standard');
    assert.equal((await runLadder(req, legacy, deps)).provider, 'oa');
    await assert.rejects(runLadder(req, legacy, { ...deps, callOpenAI: async () => { trail.push('openai'); throw Error('fixture'); } }));
    assert.deepEqual(trail, ['anthropic','openai','anthropic','openai']);
    assert.deepEqual(Array.from(store.data), before);
}
// Exercise the Next route entry points against read-only fake stores, including the loader and the real switch parser.
async function routes() {
    const { Redis } = require('@upstash/redis');
    const cache = require('@/services/redisClient');
    const ladder = require('@/lib/ai/llmLadder');
    const dealer = require('@/services/dealerGamma');
    const saved = { client: Redis.fromEnv, flag: cache.getAuthoritativeCache, mget: cache.mgetFromCache,
        ladder: ladder.runLadder, dealer: dealer.getDealerGamma, now: Date.now, secret: process.env.CRON_SECRET };
    const q = (price: number, changePct: number) => ({ price, changePct, marketTime: iso(now), lastChangeAt: iso(now), source: 'YAHOO' });
    let flag: unknown = null, available = true, readLatest = 0, modelCalls = 0;
    const local = 'http://localhost/api/';
    try {
        Date.now = () => now;
        process.env.CRON_SECRET = 'offline-fixture';
        cache.getAuthoritativeCache = async () => ({ ok: available, value: flag });
        cache.mgetFromCache = async (keys: string[]) => keys.map(k => ({
            'yahoo:nq': q(27067.5, -2.13), 'yahoo:spx': q(7342, -0.99),
            'guardian:news:digest:v2': { items: facts.news }, 'cnn:feargreed': { score: 47, updatedAt: iso(now) },
            'fedwatch:latest': { noChange: 0, ease: 0, hike: 100, daysUntilFomc: 5, scrapedAt: iso(now) },
        } as Record<string, unknown>)[k] ?? null);
        dealer.getDealerGamma = async () => null;
        Redis.fromEnv = () => ({
            get: async () => { readLatest++; return shock; },
            mget: async (...keys: string[]) => keys.map(() => null),
        }); // No write or push methods exist on the test ledger.
        ladder.runLadder = async (r: any) => {
            modelCalls++;
            assert.equal(r.dryRun, true);
            assert.equal(r.purpose, 'FuturesShock');
            const input = JSON.parse(r.userPrompt).facts;
            assert.equal(input.backdrop.futures.nq.level, 27067.5);
            assert.equal(input.context.fedWatch.daysUntilFomcAtScrape, 5);
            assert.equal(input.news.length, 4);
            return { text: serialize };
        };
        const market = require('@/app/api/market/futures-shock/route').GET;
        const admin = require('@/app/api/admin/futures-shock/route').GET;
        const cron = require('@/app/api/cron/futures-shock/route').GET;
        const headers = { authorization: 'Bearer offline-fixture' };
        const publ = () => market(new Request(local + 'market/futures-shock?locale=ja')).then((r: Response) => r.json());
        const dry = (query: string, auth = true) => admin(new Request(local + 'admin/futures-shock?' + query, { headers: auth ? headers : {} }));
        assert.deepEqual(await publ(), { active: false });
        assert.equal((await cron(new Request(local + 'cron/futures-shock', { headers }))).status, 200);
        assert.equal((await dry('dry=1&force=1', false)).status, 401);
        assert.equal((await dry('force=1')).status, 400);
        assert.equal((await (await dry('dry=1&force=1')).json()).shock.copy.en.headline, shock.copy.en.headline);
        assert.equal(modelCalls, 1);
        flag = '1'; available = false;
        assert.deepEqual(await publ(), { active: false });
        assert.equal(readLatest, 0);
        available = true;
        assert.equal((await publ()).text.headline, shock.copy.ja.headline);
        assert.equal(readLatest, 1);
    } finally {
        Redis.fromEnv = saved.client; cache.getAuthoritativeCache = saved.flag; cache.mgetFromCache = saved.mget;
        ladder.runLadder = saved.ladder; dealer.getDealerGamma = saved.dealer; Date.now = saved.now;
        if (saved.secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved.secret;
    }
}
(async () => { await workflow(); await delivery(); rendering(); await providerOrder(); await routes(); console.log('futuresShock OK'); })().catch(e => { console.error(e); process.exitCode = 1; });
