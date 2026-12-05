import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildShockBackdrop, type ShockBackdrop, cardData, triggersFor, locales, recentNews, sampleOf, type Facts, type Shock } from '@/lib/futuresShock/event';
import { checkedShock } from '@/lib/futuresShock/commentary';
import { PA_VERIFY, verifyProWithRc } from '@/lib/proAlerts/rcVerify';
import { runShock, type ShockDeps } from '@/lib/futuresShock/run';
import { PUSH_CLAIM, PUSH_STATS, pushShock, shockTarget } from '@/lib/futuresShock/push';
import { memoryStore } from '@/lib/ai/llmStore';
import { runLadder, tierOfCall, _resetLadderStateForTest } from '@/lib/ai/llmLadder';

const now = Date.parse('2026-12-04T08:46:00Z');
const iso = (at: number) => new Date(at).toISOString();
function backdrop(pct = -2.13, at = now): ShockBackdrop {
    const quote = (price: number, changePct: number) => ({ price, changePct, marketTime: iso(at), lastChangeAt: iso(at) });
    return buildShockBackdrop({ nowMs: at, nq: quote(27067.5, pct), es: quote(7342, -0.99),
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
for (const t of ['2026-12-06T23:30:00Z', '2026-12-07T05:01:00Z', '2026-11-26T15:00:00Z', '2026-11-27T18:14:59Z']) {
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
const vix = { level: 21.07, pct: 14.14, asOf: iso(now) };
const marketFacts = { ...facts, context: { ...facts.context, vix } };
const withRead = (en: string) => JSON.stringify({ ...draft, en: { ...draft.en, read: en } });
for (const text of ['NQ futures gained 2.13%.', 'NQ was up 2.13%.', 'VIX was up 21.07%.', 'VIX gained 21.07 points.',
    'NQ futures at 27,000.', 'Nasdaq futures at 27,000.', 'NQ futures +2.13%.', 'NQ futures posted a 2.13% gain.', 'The 2-year yield was 5.08%.'])
    assert.equal(checkedShock(marketFacts, trigger, withRead(text)), null, text);
for (const text of ['NQ futures fell 2.13%.', 'VIX was up 14.14%.', 'VIX at 21.07.',
    'NQ at 27,067.5.', 'NQ fell to 27,067.5.', 'Nasdaq cash index at 27,000.'])
    assert.ok(checkedShock(marketFacts, trigger, withRead(text)), text);
const unitDraft = structuredClone(draft);
for (const l of locales) unitDraft[l].watch = unitDraft[l].watch.replace('{{NQ_LEVEL}}', '{{NQ_LEVEL}}%');
assert.equal(checkedShock(marketFacts, trigger, JSON.stringify(unitDraft)), null);
const source = { ...facts.news[0], headline: 'OpenAI cuts revenue guidance by 20%',
    original: { headline: 'OpenAI cuts revenue guidance', body: 'The company cited weak demand.' } };
const cut = JSON.stringify({ ...draft, ko: { ...draft.ko, cause: '매출 지침 20% 하향 보도' } });
assert.equal(checkedShock({ ...marketFacts, news: [source] }, trigger, cut), null);
assert.equal(checkedShock({ ...marketFacts, news: [{ ...source, original: undefined }] }, trigger, cut), null);
for (const original of [{ ...source.original, headline: source.headline }, { ...source.original, body: 'Guidance was cut by 20%.' }])
    assert.ok(checkedShock({ ...marketFacts, news: [{ ...source, original }] }, trigger, cut));
const raiseNews = { ...source, original: { headline: 'OpenAI raises revenue guidance by 20%', body: 'Costs were cut by 5%.' } };
const raised = { ...marketFacts, news: [raiseNews] };
for (const [loc, correct, reversed] of [
    ['ko', '오픈AI 매출 지침 20% 상향 보도', '오픈AI 매출 지침 20% 하향 보도'],
    ['en', 'OpenAI raised revenue guidance by 20%', 'OpenAI cut revenue guidance by 20%'],
    ['en', 'OpenAI revenue guidance up 20%', 'OpenAI revenue guidance down 20%'],
    ['ja', 'OpenAIが売上見通しを20%引き上げ', 'OpenAIが売上見通しを20%引き下げ'],
] as const) {
    const copy = (cause: string) => JSON.stringify({ ...draft, [loc]: { ...draft[loc], cause } });
    assert.ok(checkedShock(raised, trigger, copy(correct)), correct);
    assert.equal(checkedShock(raised, trigger, copy(reversed)), null, reversed);
}
for (const [loc, good, bad] of [
    ['ko', 'VIX가 전일보다 상승해 21.07로 마감했다.', 'VIX가 전일보다 하락해 21.07로 마감했다.'],
    ['ko', 'VIX가 14.14% 상승했다.', 'VIX가 14.14%로 마감했다.'],
    ['en', 'VIX climbed to 21.07.', 'VIX fell to 21.07.'],
    ['ja', 'VIXは21.07に上昇した。', 'VIXは21.07に下落した。'],
    ['en', 'The Nasdaq Composite closed at 27,000.', 'The Nasdaq-100 cash index closed at 27,000.'],
    ['ko', '나스닥100 선물은 27,067.5를 기록했다.', '나스닥100 현물은 27,000에 마감했다.'],
    ['ko', 'NQ는 -2.13%였다.', 'NQ는 -2.13% 다우도 -2.13%였다.'],
    ['en', 'Nasdaq-100 futures fell 2.13%.', 'NQ fell 2.13% and the Dow fell 2.13%.'],
    ['en', 'VIX 21.07 (+14.14%) at the close.', 'NQ -2.13% FTSE -2.13% at the close.'],
] as const) {
    const copy = (read: string) => JSON.stringify({ ...draft, [loc]: { ...draft[loc], read } });
    assert.ok(checkedShock(marketFacts, trigger, copy(good)), good);
    assert.equal(checkedShock(marketFacts, trigger, copy(bad)), null, bad);
}
assert.equal(checkedShock({ ...facts, news: [{ ...facts.news[0], publishedAt: iso(now + 8 * 60000) }] }, trigger, serialize), null);
assert.equal(checkedShock({ ...facts, backdrop: backdrop(0.3) }, roll, serialize)?.chips?.[0].pct, roll.move);
const delayed = Date.parse('2026-12-04T21:05Z');
const delayedQuote = { price: 27067.5, changePct: -2.13, marketTime: '2026-12-04T20:55Z', lastChangeAt: iso(delayed) };
const delayedInputs = { nowMs: delayed, nq: delayedQuote, nasdaq: null, es: null, dow: null, spx: null, us10y: null };
const timestampOnly = { ...delayedQuote, marketTime: iso(delayed), lastChangeAt: '2026-12-04T20:55Z' };
assert.deepEqual(triggersFor(buildShockBackdrop({ ...delayedInputs, nq: timestampOnly }), [], delayed), []);
assert.ok(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...timestampOnly, lastChangeAt: iso(delayed) } }), [], delayed));
assert.equal(detect(buildShockBackdrop(delayedInputs), [], delayed), null);
assert.equal(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...delayedQuote, marketTime: '2026-12-04T21:00:00Z' } }), [], delayed), null);
assert.equal(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...delayedQuote, marketTime: null } }), [], delayed), null);
for (const closed of ['2026-12-05T15:00Z','2026-12-06T22:59Z','2026-11-26T18:30Z','2026-12-25T23:10Z',
    '2026-11-27T18:15Z','2026-12-24T23:10Z','2026-12-25T15:00Z','2026-12-31T23:01Z','2026-04-03T13:16Z']) {
    const at = Date.parse(closed);
    assert.equal(detect(backdrop(-2.13, at), [], at), null, closed);
}
const empty = structuredClone(draft);
empty.evidenceIds = [];
for (const l of locales) empty[l].cause = empty[l].why = '';
assert.match(checkedShock({ ...facts, news: [] }, trigger, JSON.stringify(empty))!.copy.ko.why, /단일 원인.*ES -0.99%/);

const sunday = Date.parse('2026-12-06T23:10Z');
const sundayBackdrop = backdrop(-2.13, sunday), sundayEvent = detect(sundayBackdrop, [], sunday)!;
for (const age of [12 * 3600000, 12 * 3600000 + 1, sunday - delayed, -1]) {
    const asOf = iso(sunday - age);
    const f = { ...facts, backdrop: { ...sundayBackdrop, yieldObservedAt: asOf }, context: { vix: { ...vix, asOf } } };
    const result = checkedShock(f, sundayEvent, JSON.stringify(empty))!;
    assert.equal(result.chips?.some(chip => chip.name === 'VIX'), age === 12 * 3600000);
    assert.equal(result.copy.en.why.includes('5.08%'), age === 12 * 3600000);
}
async function workflow() {
    const calls = { writes: 0, generated: 0, publishes: 0, pushes: 0, samples: 0 };
    const stages = new Map<string, number>();
    let b = backdrop();
    const d: ShockDeps = { now: () => now, enabled: async () => true, backdrop: async () => b, context: async b => ({ ...facts, backdrop: b }),
        samples: async (_s, _sample, dry) => { if (!dry) calls.writes++; calls.samples++; return []; },
        takeAttempt: async () => true, reserve: async e => { calls.writes++; return (stages.get(e.direction) || 0) < e.stage; },
        publish: async e => { stages.set(e.direction, e.stage); calls.writes++; calls.publishes++; return true; },
        generate: async () => { calls.generated++; return serialize; }, push: async () => { calls.pushes++; } };
    assert.equal((await runShock({ ...d, now: () => regular })).status, 'inactive');
    assert.equal((await runShock({ ...d, enabled: async () => false })).status, 'inactive');
    assert.equal(calls.samples, 0);
    assert.equal((await runShock(d, true)).status, 'dry');
    assert.deepEqual([calls.generated, calls.writes, calls.pushes], [1, 0, 0]);
    const delayedRun = { ...d, now: () => now + 10 * 60000,
        context: async (b: ShockBackdrop, at: number) => {
            assert.equal(at, now);
            return { ...facts, backdrop: b, news: [...facts.news, { ...source, id: 'late', publishedAt: iso(now + 8 * 60000) }] };
        },
        generate: async (f: Facts) => {
            assert.ok(!f.news.some(n => n.id === 'late'));
            return serialize;
        } };
    assert.equal((await runShock(delayedRun, true)).status, 'dry');
    let attempts = 0, remaining = 3;
    const capped = { ...d, takeAttempt: async () => remaining-- > 0, generate: async () => { attempts++; return '{}'; } };
    for (let cron = 0; cron < 12; cron++) await runShock(capped);
    assert.equal(attempts, 3);
    assert.equal(calls.publishes, 0);
    attempts = 0;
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
    const stages = new Map<string, string>(), stats = new Map(), leases = new Map<string, string>();
    const checkpoints: Record<string, Record<string, string>> = {};
    let devices = ['device'];
    const ledger = { smembers: async () => devices, mget: async (...keys: string[]) => keys.map(() => device),
        hgetall: async (key: string) => ({ ...checkpoints[key] }),
        eval: async (lua: string, keys: string[], args: string[]) => {
            const [key, eventKey, ownerKey, statsKey] = keys;
            if (lua === PUSH_STATS) {
                if (!stats.has(eventKey)) stats.set(eventKey, JSON.parse(args[0]));
                return 1;
            }
            if (lua === PUSH_CLAIM) {
                if (stats.has(statsKey) || stages.has(ownerKey) && stages.get(ownerKey) !== args[1]) return 0;
                stages.set(ownerKey, args[1]); return 1;
            }
            if (key.includes('pushLease')) {
                if (leases.has(key) && leases.get(key) !== args[0]) return 0;
                if (lua.includes("redis.call('DEL'")) { leases.delete(key); return 1; }
                leases.set(key, args[0]); return 1;
            }
            const saved = checkpoints[key] ??= {};
            for (let i = 0; i < args.length; i += 2) saved[args[i]] = args[i + 1];
            return 1;
        } };
    let sends = 0;
    for (const [id, stage, on] of [['a', 1, false], ['a', 1, true], ['a', 1, true], ['b', 1, true], ['c', 2, true], ['d', 2, true]] as const) {
        await pushShock(ledger as any, { ...shock, id, stage }, async () => on, async () => { sends++; return new Map([['device', 'ok']]); }, () => now);
    }
    assert.equal(sends, 2);
    assert.equal(stats.get('push:stats:shock:event:a').byLocale.ko.sent, 1);
    assert.equal(stats.get('push:stats:shock:event:c').sent, 1);
    devices = Array.from({ length: 201 }, (_, i) => 'dev-' + i);
    const event = { ...shock, id: 'resume', session: 'another-session' };
    const received: string[] = [];
    const resume = () => pushShock(ledger as any, event, async () => true, async items => {
        received.push(...items.map(i => i.id)); return new Map(items.map(i => [i.id, 'ok' as const]));
    }, () => now);
    await assert.rejects(pushShock(ledger as any, event, async () => true, async items => {
        if (received.length) throw Error('simulated batch interruption');
        received.push(...items.map(i => i.id)); return new Map(items.map(i => [i.id, 'ok' as const]));
    }, () => now));
    assert.equal(received.length, 100);
    assert.equal(await resume(), false); // overlapping drain retains the pending event
    leases.clear(); // worker lease expired before the next cron
    assert.equal(await resume(), true);
    assert.deepEqual(received, devices);
    assert.equal(stats.get('push:stats:shock:event:resume').sent, 201);
    devices = ['success', 'temporary', 'permanent', 'exhausted'];
    const retryEvent = { ...shock, id: 'retry', session: 'retry-session' };
    const batches: string[][] = [];
    const retry = () => pushShock(ledger as any, retryEvent, async () => true, async items => {
        batches.push(items.map(item => item.id));
        return new Map(items.map(({ id }) => [id, id === 'success' || id === 'temporary' && batches.length > 1
            ? 'ok' : id === 'permanent' ? 'dead' : 'fail']));
    }, () => now);
    const statsKey = 'push:stats:shock:event:retry';
    assert.equal(await retry(), false);
    assert.equal(stats.has(statsKey), false);
    assert.equal(await retry(), false);
    assert.equal(await retry(), true);
    assert.equal(await retry(), true);
    assert.deepEqual(batches, [devices, ['temporary', 'exhausted'], ['exhausted']]);
    assert.deepEqual([stats.get(statsKey).targets, stats.get(statsKey).sent, stats.get(statsKey).fail], [4, 2, 2]);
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
            { data: cardData(on, event, locale, now, isPro), locale, isPro, expanded, onPaywall() {}, toggle() {} }));
        assert.equal(render(false, shock, true), '');
        assert.equal(render(true, null, false), '');
        assert.match(render(true, shock, false), /aria-hidden="true" class="blur"/);
        for (const field of ['read', 'watch'] as const) {
            const free = cardData(true, shock, locale, now);
            assert.ok(free.active);
            assert.equal(free.text[field].length, shock.copy[locale][field].length);
            assert.ok(!render(true, shock, false).includes(shock.copy[locale][field]));
        }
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
        callOpenAI: async () => { trail.push('openai'); return { text: serialize, stop: 'end' as const, reasoningTokens: 0, usage: { input: 10, output: 10, cacheWrite: 0, cacheRead: 0 } }; },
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
    const q = (price: number, changePct: number) => ({ price, changePct, marketTime: iso(Date.now()), lastChangeAt: iso(Date.now()), source: 'YAHOO' });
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
        const free = await publ();
        for (const field of ['read', 'watch'] as const) {
            assert.equal(free.text[field].length, shock.copy.ja[field].length);
            assert.ok(!JSON.stringify(free).includes(shock.copy.ja[field]));
        }
        assert.equal(readLatest, 2);
        const accessUrl = local + 'market/futures-shock?locale=ja&access=pro';
        const gated = async () => market(new Request(accessUrl, { headers: { 'x-rc-app-user-id': 'fixture-subscriber' } }));
        for (const entitled of [false, true]) {
            Redis.fromEnv = () => ({ get: async (k: string) => k === 'futures:shock:latest' ? shock :
                entitled ? { until: now + 60000 } : { neg: now + 60000 } });
            const res = await gated(), data = await res.json();
            assert.equal(res.headers.get('cache-control'), 'private, no-store');
            assert.equal(JSON.stringify(data).includes(shock.copy.ja.watch), entitled);
            assert.equal(data.proText, entitled);
        }
        Redis.fromEnv = () => ({ get: async (k: string) => { if (k === 'futures:shock:latest') return shock; throw Error('offline'); } });
        assert.equal((await (await gated()).json()).proText, false);

        const alerts = require('@/services/proAlertsService');
        const previousFetch = globalThis.fetch, previousKeys = alerts.rcKeys;
        const counts = new Map<string, number>(), verdicts = new Map<string, { until?: number }>();
        const redis = {
            get: async (k: string) => k === 'futures:shock:latest' ? shock : verdicts.get(k),
            set: async (k: string, v: { until?: number }) => verdicts.set(k, v),
            pipeline() {
                const out: number[] = [];
                return {
                    incr(k: string) { counts.set(k, (counts.get(k) ?? 0) + 1); out.push(counts.get(k)!); },
                    expire() { out.push(1); }, exec: async () => out,
                };
            },
        };
        try {
            let calls = 0;
            const graceEnd = now + 86400000;
            globalThis.fetch = async () => {
                calls++;
                return Response.json({ subscriber: { entitlements: { pro: {
                    expires_date: iso(now - 1), grace_period_expires_date: iso(graceEnd),
                } } } });
            };
            alerts.rcKeys = () => ({ ios: 'fixture' });
            Redis.fromEnv = () => redis;
            const grace = await (await gated()).json();
            assert.equal(grace.proText, true);
            assert.equal(grace.text.read, shock.copy.ja.read);
            assert.equal((await (await gated()).json()).proText, true);
            assert.equal(calls, 1);
            const counters = Array.from(counts.keys());
            assert.equal(counters.length, 3);
            assert.ok(counters.every(k => k.startsWith('futures:shock:vrl:')));
            counts.set(counters.find(k => k.includes(':all:'))!, PA_VERIFY.all);
            verdicts.clear();
            assert.equal((await (await gated()).json()).proText, false);
            assert.equal(calls, 1);
            const alertVerdict = await verifyProWithRc('fixture-subscriber', 'ios', null,
                { store: alerts.paUpstashStore(redis), keys: alerts.rcKeys() });
            assert.equal(alertVerdict.kind, 'not_pro'); // the alert's original expiry policy and separate budget
            assert.equal(calls, 2);
            assert.equal(Array.from(counts.keys()).filter(k => k.startsWith('push:pro-alerts:v1:vrl:')).length, 3);
        } finally { globalThis.fetch = previousFetch; alerts.rcKeys = previousKeys; }

        // Replay the production reserve/attempt Lua against the in-memory interpreter.
        // Preserve native ESM import in this suite's CommonJS ts-node runner.
        const importModule = new Function('url', 'return import(url)');
        const { pathToFileURL } = require('node:url');
        const state = (await importModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href)).mockRedis();
        Redis.fromEnv = () => ({
            mget: async (...keys: string[]) => keys.map(() => null), set: async () => 'OK',
            hgetall: async () => null,
            eval: (script: string, keys: string[], args: unknown[]) => state.eval(script, keys.length, ...keys, ...args.map(String)),
        });
        let rejectedDrafts = 0;
        ladder.runLadder = async () => { rejectedDrafts++; return { text: '{}' }; };
        for (let tick = 0; tick < 12; tick++) {
            Date.now = () => now + 300000 * tick;
            const response = await cron(new Request(local + 'cron/futures-shock', { headers }));
            assert.equal(response.status, 200);
        }
        assert.equal(rejectedDrafts, 3);
    } finally {
        Redis.fromEnv = saved.client; cache.getAuthoritativeCache = saved.flag; cache.mgetFromCache = saved.mget;
        ladder.runLadder = saved.ladder; dealer.getDealerGamma = saved.dealer; Date.now = saved.now;
        if (saved.secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved.secret;
    }
}
(async () => { await workflow(); await delivery(); rendering(); await providerOrder(); await routes(); console.log('futuresShock OK'); })().catch(e => { console.error(e); process.exitCode = 1; });
