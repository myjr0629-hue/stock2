import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildShockBackdrop, type ShockBackdrop, cardData, triggersFor, locales, recentNews, observedSample, sampleOf, type Facts, type Shock } from '@/lib/futuresShock/event';
import { checkedShock as checkDraft } from '@/lib/futuresShock/commentary';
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
        us10y: { level: 5.08, chgAbs: 0.01, symbolUsed: '^TNX', marketTime: iso(at), lastChangeAt: iso(at) } });
}
const facts: Facts = {
    backdrop: backdrop(), context: { fedWatch: { hike: 100, daysUntilFomcAtScrape: 5 }, fearGreed: { score: 47 } },
    news: ['Nasdaq futures drop as OpenAI reportedly struggles to meet revenue targets', 'India surprises with outsized hike',
        'Bitcoin Falls', 'Asian shares fall'].map((headline, i) => ({ id: 'fixture-' + i, headline,
            source: i === 0 ? 'WSJ (fixture)' : 'Fixture', publishedAt: iso(now - 15 * 60_000) })),
};
const historyAt = (at: number) => {
    const earlier = at - 60000;
    return [{ price: 27068, at: earlier, es: { price: 7343, at: earlier },
        vix: { price: 21, at: earlier }, us10y: { price: 5.07, at: earlier } }];
};
const checkedShock = (f: Facts, e: NonNullable<ReturnType<typeof detect>>, raw: string) =>
    checkDraft(f, e, raw, [], historyAt(e.at));
const detect = (...args: Parameters<typeof triggersFor>) => triggersFor(...args)[0] ?? null;
const trigger = detect(facts.backdrop, historyAt(now), now)!;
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
assert.equal(detect(backdrop(-0.99), historyAt(now), now), null); // 대표 12/8: 정산가 대비 ±1.0% 부터
assert.equal(detect(backdrop(-1.0), historyAt(now), now)?.stage, 1);
assert.equal(detect(backdrop(-1.4), historyAt(now), now)?.stage, 1);
assert.equal(detect(backdrop(-2.6), historyAt(now), now)?.stage, 2);
assert.equal(detect(backdrop(2.13), historyAt(now), now)?.direction, 'up');
const regular = Date.parse('2026-12-04T14:30:00Z');
assert.equal(detect(backdrop(-2.6, regular), historyAt(regular), regular), null);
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
for (const t of ['2026-12-06T23:30:00Z', '2026-12-07T05:01:00Z', '2026-11-26T14:29:59Z', '2026-11-27T14:29:59Z']) {
    const at = Date.parse(t);
    assert.ok(detect(backdrop(-2, at), historyAt(at), at));
}
assert.equal(detect(backdrop(-2, Date.parse('2026-12-06T23:30Z')), historyAt(Date.parse('2026-12-06T23:30Z')), Date.parse('2026-12-06T23:30Z'))!.session, '2026-12-07');
assert.equal(cardData(true, shock, 'ko', regular + 29 * 60000).active, true);
assert.equal(cardData(true, shock, 'ko', regular + 30 * 60000).active, false);
assert.deepEqual(recentNews([facts.news[0], { ...facts.news[1], publishedAt: iso(now - 7 * 3600_000) },
    { ...facts.news[2], publishedAt: iso(now + 1) }], now), [facts.news[0]]);
for (const bad of [
    { ...draft, evidenceIds: ['unknown'] }, { ...draft, evidenceIds: ['fixture-1'] },
    { ...draft, en: { ...draft.en, cause: 'Buy OpenAI now' } },
]) assert.equal(checkedShock(facts, trigger, JSON.stringify(bad)), null);
// Both events come from the same quote and the same five-minute history.
const opposing = backdrop(-1.80);
const previousPrice = opposing.futures.nq!.level / 1.0214;
const opposingEvents = triggersFor(opposing, [{ at: now - 300_000, price: previousPrice }], now);
assert.deepEqual(opposingEvents.map(e => [e.basis, e.move.toFixed(2)]), [['settlement', '-1.80'], ['window', '2.14']]);
const rising = { ko: '나스닥 선물이 단기 상승했습니다.', en: 'Nasdaq futures rose over the past hour.', ja: 'ナスダック先物は短時間で上昇しました。' };
const falling = { ko: '나스닥 선물이 하락했습니다.', en: 'Nasdaq futures fell during the session.', ja: 'ナスダック先物は下落しました。' };
const directions = structuredClone(draft);
for (const loc of locales) directions[loc].read = rising[loc] + ' ' + falling[loc];
for (const e of opposingEvents) {
    const result = checkedShock({ ...facts, backdrop: opposing }, e, JSON.stringify(directions))!;
    assert.equal(result.chips?.[0].pct, e.move);
    for (const loc of locales) {
        assert.match(result.copy[loc].title, e.basis === 'window' ? /\+2\.1%/ : /-1\.8%/);
        assert.equal(result.copy[loc].read, (e.basis === 'window' ? rising : falling)[loc]);
    }
}
for (const suffix of ['', ' 가격이 30% 변했습니다.']) {
    const translated = structuredClone(draft);
    translated.ko.watch = draft.ko.watch.replace('{{NQ_LEVEL}}', '{{ES_LEVEL}}') + suffix;
    const result = checkedShock(facts, trigger, JSON.stringify(translated))!;
    for (const loc of locales) {
        assert.equal(result.copy[loc].watch, '');
        assert.equal(result.copy[loc].why, shock.copy[loc].why);
    }
}
const repeatedReference = structuredClone(draft);
repeatedReference.ko.watch += ' 개장 뒤에도 {{NQ_LEVEL}} 회복을 봅니다. 숫자 30%는 삭제됩니다.';
const repeatedCard = checkedShock(facts, trigger, JSON.stringify(repeatedReference))!;
assert.equal(repeatedCard.copy.ko.watch.match(/NQ 27,067.5/g)?.length, 2);
assert.equal(repeatedCard.copy.en.watch, shock.copy.en.watch);
const vix = { level: 21.07, pct: 14.14, asOf: iso(now), lastChangeAt: iso(now) };
const marketFacts = { ...facts, backdrop: { ...facts.backdrop, vix } };
const withRead = (en: string) => JSON.stringify({ ...draft, en: { ...draft.en, read: en } });
for (const text of ['NQ futures gained 2.13%.', 'NQ was up 2.13%.', 'VIX was up 21.07%.', 'VIX gained 21.07 points.',
    'NQ futures at 27,000.', 'Nasdaq futures at 27,000.', 'NQ futures +2.13%.', 'NQ futures posted a 2.13% gain.', 'The 2-year yield was 5.08%.'])
    assert.equal(checkedShock(marketFacts, trigger, withRead(text))?.copy.en.read, '', text);
for (const text of ['NQ futures fell 2.13%.', 'VIX was up 14.14%.', 'VIX at 21.07.',
    'NQ at 27,067.5.', 'NQ fell to 27,067.5.', 'Nasdaq cash index at 27,000.'])
    assert.equal(checkedShock(marketFacts, trigger, withRead(text))?.copy.en.read, '', text);
const unitDraft = structuredClone(draft);
for (const l of locales) unitDraft[l].watch = unitDraft[l].watch.replace('{{NQ_LEVEL}}', '{{NQ_LEVEL}}%');
assert.equal(checkedShock(marketFacts, trigger, JSON.stringify(unitDraft))?.copy.en.watch, '');
const source = { ...facts.news[0], headline: 'OpenAI cuts revenue guidance by 20%',
    original: { headline: 'OpenAI cuts revenue guidance', body: 'The company cited weak demand.' } };
const cut = JSON.stringify({ ...draft, ko: { ...draft.ko, cause: '매출 지침 20% 하향 보도' } });
assert.deepEqual(checkedShock({ ...marketFacts, news: [source] }, trigger, cut)?.evidenceIds, []);
assert.deepEqual(checkedShock({ ...marketFacts, news: [{ ...source, original: undefined }] }, trigger, cut)?.evidenceIds, []);
for (const original of [{ ...source.original, headline: source.headline }, { ...source.original, body: 'Guidance was cut by 20%.' }])
    assert.deepEqual(checkedShock({ ...marketFacts, news: [{ ...source, original }] }, trigger, cut)?.evidenceIds, []);
const raiseNews = { ...source, original: { headline: 'OpenAI raises revenue guidance by 20%', body: 'Costs were cut by 5%.' } };
const raised = { ...marketFacts, news: [raiseNews] };
for (const [loc, correct, reversed] of [
    ['ko', '오픈AI 매출 지침 20% 상향 보도', '오픈AI 매출 지침 20% 하향 보도'],
    ['en', 'OpenAI raised revenue guidance by 20%', 'OpenAI cut revenue guidance by 20%'],
    ['en', 'OpenAI revenue guidance up 20%', 'OpenAI revenue guidance down 20%'],
    ['ja', 'OpenAIが売上見通しを20%引き上げ', 'OpenAIが売上見通しを20%引き下げ'],
] as const) {
    const copy = (cause: string) => JSON.stringify({ ...draft, [loc]: { ...draft[loc], cause } });
    for (const text of [correct, reversed]) assert.deepEqual(checkedShock(raised, trigger, copy(text))?.evidenceIds, [], text);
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
    for (const text of [good, bad]) assert.equal(checkedShock(marketFacts, trigger, copy(text))?.copy[loc].read, '', text);
}
assert.equal(checkedShock({ ...facts, news: [{ ...facts.news[0], publishedAt: iso(now + 8 * 60000) }] }, trigger, serialize), null);
assert.equal(checkedShock({ ...facts, backdrop: backdrop(0.3) }, roll, serialize)?.chips?.[0].pct, roll.move);
const delayed = Date.parse('2026-12-04T21:05Z');
const delayedQuote = { price: 27067.5, changePct: -2.13, marketTime: '2026-12-04T20:55Z', lastChangeAt: iso(delayed) };
const delayedInputs = { nowMs: delayed, nq: delayedQuote, nasdaq: null, es: null, dow: null, spx: null, us10y: null };
const timestampOnly = { ...delayedQuote, marketTime: iso(delayed), lastChangeAt: '2026-12-04T20:55Z' };
assert.deepEqual(triggersFor(buildShockBackdrop({ ...delayedInputs, nq: timestampOnly }), [], delayed), []);
assert.equal(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...timestampOnly, lastChangeAt: iso(delayed) } }), historyAt(delayed), delayed), null);
assert.equal(detect(buildShockBackdrop(delayedInputs), [], delayed), null);
assert.equal(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...delayedQuote, marketTime: '2026-12-04T21:00:00Z' } }), [], delayed), null);
assert.equal(detect(buildShockBackdrop({ ...delayedInputs, nq: { ...delayedQuote, marketTime: null } }), [], delayed), null);
for (const closed of ['2026-11-26T15:00Z', '2026-11-27T18:14:59Z', '2026-12-04T21:06Z', '2026-12-04T22:59Z','2026-12-05T15:00Z','2026-12-06T22:59Z','2026-11-26T18:30Z','2026-12-25T23:10Z',
    '2026-11-27T18:15Z','2026-12-24T23:10Z','2026-12-25T15:00Z','2026-12-31T23:01Z','2026-04-03T13:16Z']) {
    const at = Date.parse(closed);
    assert.equal(detect(backdrop(-2.13, at), historyAt(at), at), null, closed);
}
const empty = structuredClone(draft);
empty.evidenceIds = [];
for (const l of locales) empty[l].cause = empty[l].why = '';
assert.match(checkedShock({ ...facts, news: [] }, trigger, JSON.stringify(empty))!.copy.ko.why, /단일 원인.*ES -0.99%/);

const sunday = Date.parse('2026-12-06T23:10Z');
const sundayBackdrop = backdrop(-2.13, sunday), sundayEvent = detect(sundayBackdrop, historyAt(sunday), sunday)!;
for (const age of [0, 12 * 3600000, 12 * 3600000 + 1, sunday - delayed, -1]) {
    const asOf = iso(sunday - age);
    const f = { ...facts, backdrop: { ...sundayBackdrop, yieldObservedAt: asOf, vix: { ...vix, asOf, lastChangeAt: iso(sunday) } } };
    const result = checkedShock(f, sundayEvent, JSON.stringify(empty))!;
    assert.equal(result.chips?.some(chip => chip.name === 'VIX'), age === 0);
    assert.equal(result.copy.en.why.includes('5.08%'), age === 0);
}
const morning = Date.parse('2026-12-04T13:00Z');
const night = morning - 12 * 3600000;
const morningHistory = [...historyAt(morning), ...historyAt(night)];
const morningEvent = detect(backdrop(-2.13, morning), morningHistory, morning)!;
for (const offset of [0, -1]) {
    const asOf = iso(night + offset);
    const input = { ...facts, backdrop: { ...backdrop(-2.13, morning), yieldObservedAt: asOf, vix: { ...vix, asOf, lastChangeAt: iso(morning) } } };
    const result = checkDraft(input, morningEvent, JSON.stringify(empty), [], morningHistory)!;
    assert.equal(result.copy.en.why.includes('5.08%'), offset === 0);
    assert.equal(result.chips?.some(c => c.name === 'VIX'), offset === 0);
}
// Keep safe sentences verbatim even when another sentence loses all of its references.
const mixed = structuredClone(draft);
const mixedWhat = { ko: '수급 불확실성이 이어집니다.', en: 'Positioning remains uncertain.', ja: '需給の不透明感が続いています。' };
for (const loc of locales) {
    Object.assign(mixed[loc], { what: mixedWhat[loc] + ' ２０％.' });
    mixed[loc].watch += ' ３０％.';
    mixed[loc].why += ' ５％.';
    mixed[loc].cause += '. ９％.';
}
mixed.ko.read = 'VIX 선물 종가 21.07로 거래됐다. ' + draft.ko.read;
mixed.en.read = 'OpenAI raised costs by 20%. ' + draft.en.read + ' VIX fell to {{VIX}}.';
mixed.ja.read = '利下げ確率は１００％です。' + draft.ja.read;
const safeCard = checkedShock(marketFacts, trigger, JSON.stringify(mixed))!;
for (const loc of locales) {
    assert.ok(safeCard.copy[loc].what.endsWith(mixedWhat[loc]));
    assert.equal(safeCard.copy[loc].cause, shock.copy[loc].cause + '.');
    for (const field of ['watch', 'why', 'read'] as const) assert.equal(safeCard.copy[loc][field], shock.copy[loc][field]);
    assert.ok(cardData(true, safeCard, loc, now, true).active);
}
const fedDraft = structuredClone(draft);
for (const loc of locales) fedDraft[loc].watch = '{{FED_HIKE}}';
const fedCard = checkedShock(marketFacts, trigger, JSON.stringify(fedDraft))!;
for (const loc of locales) assert.match(fedCard.copy[loc].watch, /100%/);
for (const read of ['VIX tumbled to 21.07.', 'VIX fell to {{VIX}}.', '{{VIX}} tumbled.', 'Nasdaq jumped.',
    'S&P rose.', 'The 10-year yield fell.', 'VIX futures closed at 21.07.', 'FedWatch cut odds were 100%.',
    'OpenAI raised costs by 20%.', 'OpenAI raised $20 billion.']) {
    const f = { ...marketFacts, news: [{ ...source, original: { headline: 'OpenAI raised $20 million', body: 'OpenAI raised revenue guidance by 20%.' } }] };
    assert.equal(checkedShock(f, trigger, withRead(read + ' ' + draft.en.read))?.copy.en.read, draft.en.read, read);
}
for (const read of ['Nasdaq fell while VIX rose.', 'Funding conditions changed in 2026.', 'S&P 500 futures fell.']) {
    assert.equal(checkedShock(marketFacts, trigger, withRead(read))?.copy.en.read, read);
}
assert.equal(checkedShock(marketFacts, trigger, withRead('VIX tumbled. OK.'))?.copy.en.read, '');
for (const [loc, read] of [['ko', '나스닥은 급등했다.'], ['ja', 'VIXは下落した。']] as const) {
    assert.equal(checkedShock(marketFacts, trigger, JSON.stringify({ ...draft, [loc]: { ...draft[loc], read } }))?.copy[loc].read, '');
}
const noMovement = sampleOf(marketFacts.backdrop, now)!;
const frozen = { ...noMovement, at: now - 60000 };
for (const field of ['vix', 'es', 'us10y'] as const) frozen[field] = { ...frozen[field]!, at: frozen.at };
const frozenCard = checkDraft(marketFacts, trigger, JSON.stringify(empty), [], [{ ...frozen, price: frozen.price + 1 }])!;
assert.deepEqual(frozenCard.chips?.map(c => c.name), ['NQ']);
assert.ok(!frozenCard.copy.en.why.includes('yield'));
assert.deepEqual(checkedShock(marketFacts, trigger, serialize)?.chips?.map(c => c.name), ['NQ', 'S&P', 'VIX']);
// An earlier distinct price proves a session move, even for a quote frozen for four hours.
for (const age of [4 * 3600000, 15 * 60000 + 1, 15 * 60000]) {
    const changedAt = iso(now - age);
    const oldHistory = historyAt(now - 4 * 3600000);
    const f = { ...marketFacts, backdrop: { ...marketFacts.backdrop,
        futures: { ...marketFacts.backdrop.futures, esAsOf: changedAt }, vix: { ...vix, lastChangeAt: changedAt },
        yieldChangedAt: changedAt } };
    const result = checkDraft(f, trigger, JSON.stringify(empty), [], oldHistory)!;
    const fresh = age === 15 * 60000;
    assert.deepEqual(result.chips?.map(c => c.name), fresh ? ['NQ', 'S&P', 'VIX'] : ['NQ']);
    assert.equal(result.copy.en.why.includes('5.08%'), fresh);
}
for (const earlier of [[], [frozen], [{ at: delayed, price: 100 }], [{ at: now, price: 100 }]]) {
    assert.deepEqual(triggersFor(facts.backdrop, earlier, now, true), []);
}
// Exercise the collector's actual cold-start/unchanged-price timestamp logic without a network or Redis connection.
async function feedReplay() {
    const { mock } = require('node:test');
    const cache = require('@/services/redisClient');
    const close = require('@/services/futuresCashClose');
    const { runMarketFeed } = require('@/services/jobs/marketFeedJob');
    const { storedBackdrop } = require('@/lib/futuresShock/inputs');
    const rows = new Map<string, unknown>();
    const saved = { fetch, get: cache.getFromCache, set: cache.setInCache, mget: cache.mgetFromCache, close: close.captureFuturesCashClose };
    const first = Date.parse('2026-12-04T21:05:00Z'), open = Date.parse('2026-12-06T23:00:00Z');
    let vendor = first - 10 * 60000, price = 27067.5;
    mock.timers.enable({ apis: ['Date'], now: first });
    try {
        globalThis.fetch = async () => Response.json({ chart: { result: [{ meta: {
            regularMarketTime: vendor / 1000, regularMarketPrice: price, previousClose: 27650,
        } }] } });
        cache.getFromCache = async (key: string) => rows.get(key);
        cache.mgetFromCache = async (keys: string[]) => keys.map(k => rows.get(k) ?? null);
        cache.setInCache = async (key: string, v: unknown) => { rows.set(key, v); return true; };
        close.captureFuturesCashClose = async () => true;
        const collect = async () => {
            const result = await runMarketFeed({ only: ['NQ=F'], fearGreed: false, vixCheck: false, newsBaseUrl: '' });
            assert.equal(result.ok, 1);
            return storedBackdrop(Date.now());
        };
        const cold = await collect();
        assert.equal(cold.futures.nqAsOf, iso(first));
        assert.equal(detect(cold, historyAt(first), first), null);
        mock.timers.setTime(first + 60000);
        vendor = Date.now();
        assert.equal(detect(await collect(), historyAt(vendor), vendor), null);
        mock.timers.setTime(open);
        vendor = open;
        const firstNight = await collect();
        const baseline = observedSample(firstNight, open)!;
        assert.ok(baseline);
        assert.equal(detect(firstNight, [], open), null);
        mock.timers.setTime(open + 60000);
        vendor = Date.now();
        assert.equal(detect(await collect(), [baseline], vendor), null);
        mock.timers.setTime(open + 120000);
        vendor = Date.now();
        price -= 1;
        assert.ok(detect(await collect(), [baseline], vendor));
    } finally {
        mock.timers.reset();
        globalThis.fetch = saved.fetch; cache.getFromCache = saved.get; cache.setInCache = saved.set;
        cache.mgetFromCache = saved.mget; close.captureFuturesCashClose = saved.close;
    }
}
async function workflow() {
    const calls = { writes: 0, generated: 0, publishes: 0, pushes: 0, samples: 0 };
    const stages = new Map<string, number>();
    let b = backdrop();
    const d: ShockDeps = { now: () => now, enabled: async () => true, backdrop: async () => b, context: async b => ({ ...facts, backdrop: b }),
        samples: async (_s, _sample, dry) => { if (!dry) calls.writes++; calls.samples++; return historyAt(now); },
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
    const invalid = serialize.replace('fixture-0', 'unknown');
    assert.equal((await runShock({ ...d, generate: async () => { attempts++; return invalid; } })).status, 'rejected');
    assert.deepEqual([attempts, calls.publishes, calls.pushes], [2, 0, 0]);
    assert.equal((await runShock({ ...d, generate: async (_f, _e, _dry, retry) => retry ? serialize : invalid })).status, 'published');
    assert.equal((await runShock(d)).status, 'already-seen');
    b = backdrop(-2.6);
    assert.equal((await runShock(d)).status, 'published');
    b = backdrop(2);
    assert.equal((await runShock(d)).status, 'published');
    assert.deepEqual([calls.publishes, calls.pushes], [3, 3]);
    // 12/22: 원인 없이 나간 브리핑은 원인 기사가 나온 뒤 다시 쓴다 — 알림·새 발행 없이, 근거가 확인될 때만.
    b = backdrop(2);
    const unexplained = JSON.stringify({ ...JSON.parse(serialize), evidenceIds: [] });
    let shown: Shock | null = null, slots = 1;
    const revised: Shock[] = [];
    const rd: ShockDeps = { ...d, reserve: async () => false, takeAttempt: async () => { throw Error('first-publication budget'); },
        current: async () => shown, takeRevision: async () => slots-- > 0, revise: async e => { revised.push(e); return true; } };
    const base = triggersFor(b, historyAt(now), now)[0];
    const first = checkDraft({ ...facts, backdrop: b }, base, unexplained, [], historyAt(now))!;
    assert.equal(first.sources.length, 0);
    assert.equal((await runShock(rd)).status, 'already-seen');            // 떠 있는 글 없음
    shown = { ...first, sources: facts.news.slice(0, 1) };
    assert.equal((await runShock(rd)).status, 'already-seen');            // 원인이 이미 있음
    for (const other of [{ direction: 'down' as const }, { session: '2020-01-02' }, { expiresAt: now }]) {
        shown = { ...first, ...other };
        assert.equal((await runShock(rd)).status, 'already-seen');
    }
    assert.equal(slots, 1);
    shown = first;
    const pushes = calls.pushes, publishes = calls.publishes;
    assert.equal((await runShock({ ...rd, generate: async () => unexplained })).status, 'already-seen');   // 여전히 근거 없음 → 그대로
    assert.equal(revised.length, 0);
    slots = 1;
    assert.equal((await runShock(rd)).status, 'revised');
    assert.equal(revised[0].id, first.id);
    assert.ok(revised[0].sources.length > 0);
    assert.deepEqual([calls.pushes, calls.publishes], [pushes, publishes]);
    assert.equal((await runShock(rd)).status, 'already-seen');            // 간격 안
    // 움직임이 문턱 아래로 줄어도 절반 이상 남았으면 다시 쓰고, 되돌렸으면 그대로 둔다
    slots = 1; b = backdrop(0.93);
    assert.equal((await runShock(rd)).status, 'revised');
    assert.equal(revised[1].pct, 0.93);
    slots = 1; b = backdrop(0.3);
    assert.equal((await runShock(rd)).status, 'below-threshold');
    assert.equal(slots, 1);
    const { shockNews } = require('../src/lib/futuresShock/inputs');
    const old = (id: string, ms: number) => ({ id, k: id, summaryEN: 'EN ' + id, source: 'CNBC', publishedAt: iso(ms) });
    const doc = { v: 1, day: 'x', at: '', items: [old('fixture-0', now - 60_000), old('law', now - 5 * 3600_000), old('stale', now - 7 * 3600_000), old('future', now + 60_000)] };
    assert.deepEqual(shockNews([{ ...source, id: 'fixture-0' }], [doc, doc, null], now).map((n: { id: string; headline: string }) => [n.id, n.headline]),
        [['fixture-0', source.headline], ['law', 'EN law']]);
    const sanitized: Shock[] = [];
    const result = await runShock({ ...d, backdrop: async () => marketFacts.backdrop, reserve: async () => true,
        generate: async () => JSON.stringify(mixed), publish: async event => { sanitized.push(event); return true; } });
    assert.equal(result.status, 'published');
    assert.deepEqual(sanitized[0].copy, safeCard.copy);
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
    const ledger = { get: async (key: string) => stats.get(key),
        set: async (key: string, value: unknown, opts: { nx: boolean }) => {
            if (opts.nx && stats.has(key)) return null;
            stats.set(key, structuredClone(value)); return 'OK';
        }, smembers: async () => devices, mget: async (...keys: string[]) => keys.map(() => device),
        hgetall: async (key: string) => ({ ...checkpoints[key] }),
        eval: async (lua: string, keys: string[], args: string[]) => {
            const [key, eventKey, ownerKey, statsKey] = keys;
            if (lua === PUSH_STATS) {
                const previous = stats.get(eventKey), next = JSON.parse(args[0]);
                const daily = stats.get(key) ?? { targets: 0, sent: 0, fail: 0 };
                for (const field of ['targets', 'sent', 'fail']) daily[field] += next[field] - (previous?.[field] ?? 0);
                stats.set(key, daily);
                stats.set(eventKey, next);
                leases.delete(keys[2]);
                return 1;
            }
            if (lua === PUSH_CLAIM) {
                if (stats.has(statsKey) && !stats.get(statsKey).pending || stages.has(ownerKey) && stages.get(ownerKey) !== args[1]) return 0;
                stages.set(ownerKey, args[1]); return 1;
            }
            if (key.includes('pushLease')) {
                if (leases.has(key) && leases.get(key) !== args[0]) return 0;
                if (lua.includes("redis.call('DEL'")) { leases.delete(key); return 1; }
                leases.set(key, args[0]); return 1;
            }
            const saved = checkpoints[key] ??= {};
            if (leases.get(keys[1]) !== args[0]) return 0;
            for (let i = 1; i < args.length; i += 2) saved[args[i]] = args[i + 1];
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
    const firstDevices = devices;
    devices = [...devices.slice(1), 'late-arrival', 'another-late-arrival'];
    leases.clear(); // worker lease expired before the next cron
    assert.equal(await resume(), true);
    assert.deepEqual(received, firstDevices);
    assert.equal(stats.get('push:stats:shock:event:resume').total, 201);
    assert.equal(stats.get('push:stats:shock:event:resume').sent, 201);
    devices = ['success', 'temporary', 'permanent', 'exhausted'];
    const retryEvent = { ...shock, at: now - 14 * 60000, id: 'retry', session: 'retry-session' };
    let clock = now;
    const batches: string[][] = [];
    const sendRetry: Parameters<typeof pushShock>[3] = async items => {
        batches.push(items.map(item => item.id));
        return new Map(items.map(({ id }) => [id, id === 'success' || id === 'temporary' && batches.length > 1
            ? 'ok' : id === 'permanent' ? 'dead' : 'fail']));
    };
    const pending = new Map([[retryEvent.id, retryEvent]]);
    const { drainShockQueue } = require('@/lib/futuresShock/service');
    const queue = { ...ledger, hgetall: async (key: string) => key === 'futures:shock:pending' ? Object.fromEntries(pending) : ledger.hgetall(key),
        hdel: async (_key: string, id: string) => pending.delete(id) };
    const retry = async () => {
        await drainShockQueue(queue, async () => true, sendRetry, () => clock);
        return pending.size === 0;
    };
    const statsKey = 'push:stats:shock:event:retry';
    assert.equal(await retry(), false);
    assert.deepEqual([stats.get(statsKey).sent, stats.get(statsKey).fail, stats.get(statsKey).pending], [1, 1, true]);
    const daily = stats.get('push:stats:shock:' + shock.day);
    assert.equal(daily.sent, 204);
    clock += 5 * 60000;
    devices = [...devices, 'new-device'];
    assert.equal(await retry(), false);
    assert.equal(await retry(), true);
    assert.equal(await retry(), true);
    assert.deepEqual(batches, [devices.slice(0, 4), ['temporary', 'exhausted'], ['exhausted']]);
    assert.equal(daily.sent, 205);
    assert.deepEqual([stats.get(statsKey).targets, stats.get(statsKey).sent, stats.get(statsKey).fail], [4, 2, 2]);
    assert.equal(stats.get(statsKey).total, 4);
    devices = ['first', 'second'];
    const churn = { ...shock, id: 'churn', session: 'churn-session' };
    const deliveries: string[][] = [];
    const push = () => pushShock(ledger as any, churn, async () => true, async items => {
        deliveries.push(items.map(item => item.id));
        return new Map(items.map(({ id }) => [id, id === 'second' && deliveries.length === 1 ? 'fail' : 'ok']));
    }, () => now);
    assert.equal(await push(), false);
    devices = ['second'];
    assert.equal(await push(), true);
    assert.equal(await push(), true);
    assert.deepEqual(deliveries, [['first', 'second'], ['second']]);
    const final = stats.get('push:stats:shock:event:churn');
    assert.deepEqual([final.total, final.targets, final.sent, final.fail], [2, 2, 2, 0]);
    assert.equal(final.byLocale.ko.sent, 2);
    assert.equal(final.byPlatform.ios.sent, 2);
    assert.equal(daily.sent, 207);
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
            'yahoo:nq': q(27067.5, -2.13), 'yahoo:spx': { ...q(7342, -0.99), lastChangeAt: iso(now - 4 * 3600000) },
            'yahoo:tnx': { ...q(5.08, 0.2), change: 0.01 }, 'yahoo:vix': q(21.07, 14.14),
            'guardian:news:digest:v2': { items: facts.news }, 'cnn:feargreed': { score: 47, updatedAt: iso(now) },
            'fedwatch:latest': { noChange: 0, ease: 0, hike: 100, daysUntilFomc: 5, scrapedAt: iso(now) },
        } as Record<string, unknown>)[k] ?? null);
        dealer.getDealerGamma = async () => null;
        Redis.fromEnv = () => ({
            get: async () => { readLatest++; return shock; },
            hgetall: async () => ({ prior: historyAt(now)[0] }),
        }); // No write or push methods exist on the test ledger.
        ladder.runLadder = async (r: any) => {
            modelCalls++;
            assert.equal(r.dryRun, true);
            assert.equal(r.purpose, 'FuturesShock');
            const input = JSON.parse(r.userPrompt).facts;
            assert.equal(input.backdrop.futures.nq.level, 27067.5);
            assert.equal(input.backdrop.futures.es, null);
            assert.equal(input.backdrop.us10y.level, 5.08);
            assert.equal(input.context.vix.level, 21.07);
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
        const gated = async (ip = '192.0.2.1') => market(new Request(accessUrl, { headers: { 'x-rc-app-user-id': 'fixture-subscriber', 'x-forwarded-for': ip } }));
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
            const ipKey = counters.find(k => k.includes(':ip:'))!;
            const allKey = counters.find(k => k.includes(':all:'))!;
            counts.set(ipKey, PA_VERIFY.ip);
            verdicts.clear();
            for (let i = 0; i < 3; i++) assert.equal((await (await gated()).json()).proText, false);
            assert.equal(counts.get(allKey), 1);
            assert.equal(calls, 1);
            assert.equal((await (await gated('192.0.2.2')).json()).proText, true);
            assert.equal(counts.get(allKey), 2);
            assert.equal(calls, 2);
            counts.set(counters.find(k => k.includes(':all:'))!, PA_VERIFY.all);
            verdicts.clear();
            assert.equal((await (await gated('192.0.2.2')).json()).proText, false);
            assert.equal(calls, 2);
            const alertVerdict = await verifyProWithRc('fixture-subscriber', 'ios', null,
                { store: alerts.paUpstashStore(redis), keys: alerts.rcKeys() });
            assert.equal(alertVerdict.kind, 'not_pro'); // the alert's original expiry policy and separate budget
            assert.equal(calls, 3);
            assert.equal(Array.from(counts.keys()).filter(k => k.startsWith('push:pro-alerts:v1:vrl:')).length, 3);
        } finally { globalThis.fetch = previousFetch; alerts.rcKeys = previousKeys; }

        // Replay the production reserve/attempt Lua against the in-memory interpreter.
        // Preserve native ESM import in this suite's CommonJS ts-node runner.
        const importModule = new Function('url', 'return import(url)');
        const { pathToFileURL } = require('node:url');
        const state = (await importModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href)).mockRedis();
        const samples: Record<string, unknown> = { prior: historyAt(now)[0] };
        Redis.fromEnv = () => ({
            get: async () => null,
            hgetall: async (key: string) => key.includes('overnight:') ? samples : null,
            multi: () => ({ hsetnx: (_key: string, id: string, value: unknown) => ({ expire: () => ({ exec: async () => { samples[id] ??= value; } }) }) }),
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
        // 12/22 다시 쓰기 저장: 간격·횟수 상한, 원인 없는 같은 사건만 교체, 만료 유지
        const { REVISE, TAKE_REVISION } = require('@/lib/futuresShock/service');
        const run = (script: string, keys: string[], ...args: string[]) => state.eval(script, keys.length, ...keys, ...args);
        assert.equal(await run(TAKE_REVISION, ['rev:n', 'rev:wait']), 1);
        assert.equal(await run(TAKE_REVISION, ['rev:n', 'rev:wait']), 0);
        const blank = { ...shock, sources: [], at: shock.at - 1 };
        const put = (v: object) => run("return redis.call('SET',KEYS[1],ARGV[1],'EX',900) and 1 or 0", ['rev:latest'], JSON.stringify(v));
        // 모의 해석기에 목록 명령이 없어 기록용 LPUSH 한 줄만 빼고 판정·교체 원문을 그대로 돌린다
        const revise = (v: object) => run(REVISE.replace(/^redis\.call\('LPUSH'.*$/m, ''), ['rev:latest', 'rev:day'], JSON.stringify(v));
        assert.equal(await revise(shock), 0);
        for (const kept of [shock, { ...blank, id: 'other' }, { ...blank, at: shock.at + 1 }]) { await put(kept); assert.equal(await revise(shock), 0); }
        await put(blank);
        assert.equal(await revise(shock), 1);
        assert.equal(await revise(shock), 0);
    } finally {
        Redis.fromEnv = saved.client; cache.getAuthoritativeCache = saved.flag; cache.mgetFromCache = saved.mget;
        ladder.runLadder = saved.ladder; dealer.getDealerGamma = saved.dealer; Date.now = saved.now;
        if (saved.secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved.secret;
    }
}
(async () => { await feedReplay(); await workflow(); await delivery(); rendering(); await providerOrder(); await routes(); console.log('futuresShock OK'); })().catch(e => { console.error(e); process.exitCode = 1; });
