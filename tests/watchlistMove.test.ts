import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { memoryStore } from '../src/lib/ai/llmStore';
import { buildMoveFacts, movePeer, moveDirection, releaseTime, MOVE_SYSTEM, REVIEW_SYSTEM, type MoveArticle } from '../src/lib/ai/watchlistMove';
import { alreadyReported, checkMove, relatedEarlier, reviewFailure, publisher } from '../src/lib/ai/watchlistMoveGuard';
import { buildWhyFacts } from '../src/lib/ai/watchlistWhy';

const cache = new Map<string, any>(), claims = new Set<string>();
const reads: string[][] = [];
let failRead = false, failWrite = false;
function stub(id: string, exports: unknown) {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports } as any;
}
const day = '2026-12-21', at = Date.parse(day + 'T21:05:00Z');
const row = (changePct: number) => ({ session: 'closed', price: 110, changePct });
const article = (title: string, source = 'Reuters', publishedAt = day + 'T19:30:00Z'): MoveArticle =>
    ({ title, source, via: 'ticker', publishedAt });
const news = article('Nvidia shares rise after winning a supply contract with Zenith');
function make(items = [news], change = 2, ticker = 'NVDA', now = at, releases: number[] = []) {
    const f = buildWhyFacts(ticker, row(change), null, [], null, movePeer(ticker), { SPY: row(0.5), SMH: row(1) }, now)!;
    return buildMoveFacts(f, now, items, releases);
}
const line = { cause: 'company', evidence: [1],
    en: 'Nvidia shares rose after the company won a supply contract with Zenith.',
    ko: '엔비디아는 제니스와 공급 계약을 맺은 뒤 주가가 올랐습니다.',
    ja: 'エヌビディアはゼニスとの供給契約を受けて株価が上昇しました。' };
const review = { supported: true, one_event: true, today: true, fresh: true, direction_ok: true, same_meaning: true, ko_natural: true, ja_natural: true, reason: '일치' };
function reason(f: ReturnType<typeof make>, patch: object = {}) {
    const r = checkMove(JSON.stringify({ ...line, ...patch }), f);
    return r.ok ? 'pass' : r.reason;
}
const claim = async (k: string) => !claims.has(k) && !!claims.add(k);
const mget = async (keys: string[]) => { reads.push(keys); if (failRead) throw Error(); return keys.map(k => cache.get(k) ?? null); };
stub('../src/services/redisClient', {
    getFromCache: async (k: string) => cache.get(k) ?? null,
    mgetFromCache: mget, mgetFromCacheStrict: mget,
    setInCache: async (k: string, v: unknown) => { if (failWrite) return false; cache.set(k, v); return true; },
    claimAiRegenSlot: claim,
});
stub('../src/services/watchlistBatchService', { processWatchlistBatch: async (ts: string[]) => ({
    results: ts.map(ticker => ({ ticker, realtime: { ...row(ticker === 'NVDA' ? 2 : 1), session: 'post', extendedPrice: 99, extendedChangePct: -1 } })),
}) });
const background: Function[] = [];
stub('next/server', { ...require('next/server'), after: (fn: Function) => background.push(fn) });
const { MOVE_SWITCH, moveEnabled, retainMoveNews, refreshMoveNews, moveNewsKey } = require('../src/services/watchlistMoveNews');
const { decideMove, PROMPTS, MOVE_CAP, MOVE_CAP_OPEN, callMoveModel, moveKey, prepareMoveBatch } = require('../src/services/watchlistMoveShadow') as typeof import('../src/services/watchlistMoveShadow');
beforeEach(() => { cache.clear(); claims.clear(); reads.length = 0; failRead = failWrite = false; background.length = 0; });

test('RKLB, NIO: two original out-of-window headlines, exact ET edges, early close, daylight saving', () => {
    for (const [t, time, title] of [
        ['RKLB', '04:52:01', 'Rocket Lab Takes Iridium In-House as Viasat Order and Space Force Flight Lift Shares'],
        ['NIO', '07:55:00', 'Hong Kong Auto Stocks Rally Broadly, Led by NIO and XPeng as Brokerages Turn Bullish on Supply-Chain Upside'],
    ]) {
        const a = article(title, 'Reuters', day + 'T' + time + 'Z');
        const f = make([a], 2, t);
        assert.equal(f.articles.length, 0);
        assert.equal(reason({ ...f, articles: [a] }), 'time');
    }
    for (const [date, start, close] of [[day, 9, 21], ['2026-12-24', 9, 18], ['2026-06-15', 8, 20]] as const) {
        const clock = (h: number) => Date.parse(date + 'T' + String(h).padStart(2, '0') + ':00:00Z');
        for (const [ms, size] of [[clock(start) - 1, 0], [clock(start), 1], [clock(close), 1], [clock(close) + 1, 0]]) {
            assert.equal(make([{ ...news, publishedAt: new Date(ms).toISOString() }], 2, 'NVDA', clock(close) + 300000).articles.length, size);
        }
    }
    assert.equal(make([{ ...news, publishedAt: day + 'T11:00:00' }]).articles.length, 0);
});

test('12/23 evening recaps explain the finished session; other evening headlines stay out', () => {
    const date = '2026-12-23', evening = Date.parse(date + 'T23:30:00Z');
    const build = (t: string, change: number, items: MoveArticle[], now = evening, session = 'closed') => {
        const r = (c: number) => session === 'pre' ? { session, price: 110, changePct: 1, extendedPrice: 111, extendedChangePct: c } : { ...row(c), session };
        return buildMoveFacts(buildWhyFacts(t, r(change), null, [], null, movePeer(t), { SPY: r(0.8), SMH: r(1.8) }, now)!, now, items);
    };
    const late = (title: string, source = 'The Motley Fool', time = '22:50:00') => article(title, source, date + 'T' + time + 'Z');
    const kept = (t: string, change: number, a: MoveArticle, now = evening) => build(t, change, [a], now).articles.length === 1;
    const spacex = late('Stock Market Today, Dec. 23: Nvidia Rises on Reports of $250 Billion SpaceX Chip Order');
    // The two that were lost on the day.
    assert.ok(kept('NVDA', 4.3578, spacex));
    assert.ok(kept('AVGO', 2.81, late('Broadcom (NASDAQ:AVGO) Stock Jumps 2.8% Following Analyst Upgrade', 'MarketBeat', '22:08:00')));
    assert.ok(kept('NVDA', 4.3578, late('Nvidia closes higher after reports of a SpaceX chip order')));
    // Another date, the wrong direction, another stock, or a different percentage.
    assert.ok(!kept('NVDA', 4.3578, late('Stock Market Today, Dec. 22: Nvidia Rises on Reports of SpaceX Chip Order')));
    assert.ok(!kept('NVDA', -4.3578, spacex));
    assert.ok(!kept('AVGO', 2.81, spacex));
    assert.ok(!kept('AVGO', 2.81, late('Broadcom Stock Jumps 6.4% Following Analyst Upgrade')));
    // A title that only repeats the price is not worth another model call.
    for (const title of ['Nvidia (NASDAQ:NVDA) Shares Up 4.4% - Time to Buy?', 'Nvidia (NVDA) Up 4.4%: GF Value $190 vs $140']) assert.ok(!kept('NVDA', 4.3578, late(title, 'MarketBeat')), title);
    // After-hours moves never explain the finished session, even without saying so.
    for (const title of ['Nvidia stock jumps after takeover report', 'Nvidia stock jumps today after takeover report', 'Nvidia shares rise 4.4% in after-hours trading on SpaceX order',
        'Nvidia shares rise 4.4% in extended trading on SpaceX order', 'Dec. 23: Nvidia Rises in Late Trading on SpaceX Order', 'Dow futures: Nvidia closes higher on SpaceX order']) assert.ok(!kept('NVDA', 4.3578, late(title)), title);
    // Printed before this close, "closes higher" is about an earlier session, in every session.
    const early = article('Nvidia closes higher after reports of a SpaceX chip order', 'Reuters', date + 'T10:00:00Z');
    assert.ok(!kept('NVDA', 4.3578, early));
    for (const session of ['pre', 'reg']) assert.equal(build('NVDA', 1, [early], Date.parse(date + (session === 'pre' ? 'T11:00:00Z' : 'T16:00:00Z')), session).articles.length, 0);
    // Not before it is printed, not after midnight, and only for a finished session.
    assert.ok(!kept('NVDA', 4.3578, spacex, Date.parse(date + 'T22:00:00Z')));
    assert.ok(!kept('NVDA', 4.3578, article(spacex.title, spacex.source, '2026-12-24T05:00:00Z'), Date.parse('2026-12-24T06:00:00Z')));
    // Results released after the bell cannot explain the session before them.
    const nke = build('NKE', 2.31, [late('Nike Stock Jumps 2.3% After Earnings Beat', 'Reuters')]);
    const say = { cause: 'company', evidence: [1], en: 'Nike shares rose after the company reported quarterly earnings above estimates.', ko: '나이키는 분기 실적이 예상을 웃돈 뒤 주가가 올랐습니다.', ja: 'ナイキは四半期決算が予想を上回り株価が上昇しました。' };
    const nikeCheck = checkMove(JSON.stringify(say), nke);
    assert.equal(nikeCheck.ok ? 'pass' : nikeCheck.reason, 'earnings');
    const f = build('NVDA', 4.3578, [spacex]);
    const ok = checkMove(JSON.stringify({ cause: 'company', evidence: [1], en: 'Nvidia shares rose after reports of a large chip order from SpaceX.',
        ko: '엔비디아는 스페이스X가 대규모 칩을 주문했다는 보도 뒤 주가가 올랐습니다.', ja: 'エヌビディアはスペースXによる大規模な半導体注文の報道を受けて株価が上昇しました。' }), f);
    assert.ok(ok.ok, ok.ok ? '' : ok.reason);
});

test('12/22 pre-market: overnight report, coordinated subjects and the archived chip headline', async () => {
    const date = '2026-12-22', now = Date.parse(date + 'T09:30:00Z');
    const pre = (changePct: number) => ({ session: 'pre', price: 110, changePct: 1, extendedPrice: 106, extendedChangePct: changePct });
    const joint = article('House Passes Chip Control Bill; Nvidia and AMD Fall 5%, TSMC and Broadcom Drop Over 3%', 'NewsBreak', date + 'T08:34:00Z');
    const facts = (t: string, items: MoveArticle[]) => {
        const f = buildWhyFacts(t, pre(-3.85), null, [], null, movePeer(t), { SPY: pre(-0.3), SMH: pre(-3.4) }, now)!;
        assert.equal(f.session, 'pre');
        return buildMoveFacts(f, now, items);
    };
    assert.equal(facts('NVDA', [joint]).articles.length, 1);
    // The evening recap describes the previous session.
    assert.equal(facts('NVDA', [{ ...joint, publishedAt: date + 'T02:00:00Z' }]).articles.length, 0);
    for (const t of ['NVDA', 'AMD']) assert.equal(moveDirection(t, joint.title, -4, 'company'), true);
    for (const title of ['A supplier to Nvidia and AMD falls 5%', 'Demand for Nvidia and AMD falls after export bill', 'Demand For Nvidia and AMD Falls After Export Bill', 'Nvidia and AMD sales fall after export bill'])
        assert.equal(moveDirection('AMD', title, -4, 'company'), false, title);
    const orig = Date.now;
    Date.now = () => now;
    try {
        cache.set('postmarket:cross-brief-v4:' + date, { date, guard: { ok: true }, reportEvidence: { news: [
            { ...joint, id: 'move-1', title: 'Chip stocks fall after a new export vote' },
            { ...joint, id: 'market-1', title: 'Chip stocks slide after the export bill passes' },
        ] } });
        cache.set('newsarchive:v1:' + date, { items: [{ summaryEN: 'Chip stocks fall after House passes bill tightening AI export controls', source: 'CNBC', publishedAt: date + 'T09:26:00Z' }] });
        // One company title is required before a group headline may explain the move.
        cache.set(moveNewsKey('NVDA'), [{ ...joint, ref: 'r1', fetchedAt: now }]);
        const run = await prepareMoveBatch(['NVDA'], { NVDA: pre(-3.85), SPY: pre(-0.3), SMH: pre(-3.4) }, now, null, null, new Map());
        await run('NVDA');
        const titles = cache.get(moveKey('NVDA', date)).facts.articles.map((a: MoveArticle) => a.title);
        assert.ok(titles.includes('Chip stocks fall after House passes bill tightening AI export controls'));
        assert.ok(titles.includes('Chip stocks slide after the export bill passes'));
        assert.ok(!titles.includes('Chip stocks fall after a new export vote'));
        assert.equal(titles.length, 3);
    } finally { Date.now = orig; }
});

test('12/22 second round: shared verbs, group-first lists, mislabeled cause and confirming report first', () => {
    const joint = 'Nvidia fell 4.7% and AMD 4.8% premarket. The House voted 331–0 to tighten export controls on China.';
    for (const [t, ok] of [['NVDA', true], ['AMD', true], ['AVGO', false]] as const) assert.equal(moveDirection(t, joint, -4.8, 'company'), ok, t);
    assert.equal(moveDirection('AMD', 'Demand fell 4.7% and AMD 4.8% margin held', 4.8, 'company'), false);
    const list = 'Chip Stocks Nvidia, AMD, and Broadcom Are Tumbling After House Vote on Exports';
    assert.equal(moveDirection('AVGO', list, -3.7, 'sector'), true);
    assert.equal(moveDirection('AVGO', 'Chip Stocks Buyers Are Tumbling Into Trouble After Vote', -3.7, 'sector'), false);
    for (const t of ['NVDA', 'AMD', 'AVGO']) assert.equal(moveDirection(t, 'Nvidia, AMD and Broadcom fall after House vote', -3, 'company'), true, t);
    assert.equal(moveDirection('NVDA', 'Suppliers of Nvidia, AMD and Broadcom fall after House vote', -3, 'company'), false);
    const a = article('Nvidia faces new limits: House passes export controls bill', 'CNBC');
    const b = article('Nvidia and ASML stock fall after Congress passes export controls bill', 'MarketWatch');
    const patch = { cause: 'sector', evidence: [1, 2], en: 'Nvidia fell with other chip names after Congress passed an export controls bill.',
        ko: '미국 의회가 수출 통제 법안을 통과시킨 뒤 엔비디아 주가가 내렸습니다.', ja: '米議会が輸出規制法案を可決したことを受け、エヌビディアの株価は下げました。' };
    const f = make([a, b], -4.7), r = checkMove(JSON.stringify({ ...patch, evidence: [1 + f.articles.findIndex(x => x.title === a.title), 1 + f.articles.findIndex(x => x.title === b.title)] }), f);
    assert.ok(r.ok, r.ok ? '' : r.reason);
    assert.equal(r.cited[0].title, b.title);
    assert.equal(r.line.cause, 'company');
});

test('a form failure gets exactly one rewrite; an empty answer is asked once more only when a headline states a cause', async () => {
    const f = make(), at = Date.parse(day + 'T16:00:00Z'), ok = JSON.stringify(line);
    const bad = JSON.stringify({ ...line, en: line.en.replace(/\.$/, ', down about 9%.') });
    assert.equal((checkMove(bad, f) as { reason?: string }).reason, 'number');
    const go = async (answers: string[]) => {
        cache.clear();
        const inputs: any[] = [];
        const r = await decideMove(f, at, memoryStore(), async () => true, async (system, input) => {
            if (system !== MOVE_SYSTEM) return { raw: JSON.stringify({ supported: true, one_event: true, today: true, fresh: true, direction_ok: true, same_meaning: true, ko_natural: true, ja_natural: true, reason: '일치' }) };
            inputs.push(input);
            return { raw: answers[inputs.length - 1], cost: 0.001 };
        });
        return { r, inputs };
    };
    const fixed = await go([bad, ok]);
    assert.equal(fixed.r.status, 'ai'); assert.equal(fixed.inputs.length, 2);
    assert.equal(fixed.inputs[1].rejected, bad); assert.match(fixed.inputs[1].fix, /digits/);
    assert.equal(fixed.r.writer?.cost, 0.002);
    const twice = await go([bad, bad]);
    assert.equal(twice.r.status, 'none'); assert.equal(twice.inputs.length, 2);
    const nothing = JSON.stringify({ cause: 'none', evidence: [], en: '', ko: '', ja: '' });
    const empty = await go([nothing, nothing]);
    assert.equal(empty.r.status, 'none'); assert.equal(empty.inputs.length, 2);
});

test('a verified reason survives an empty retry in the same session, not a reversal or a new session', async () => {
    const orig = Date.now, now = Date.parse(day + 'T16:00:00Z');
    Date.now = () => now;
    const rows = (c: number) => ({ NVDA: { session: 'reg', price: 110, changePct: c }, SPY: { session: 'reg', price: 1, changePct: 0.1 }, SMH: { session: 'reg', price: 1, changePct: 0.2 } });
    try {
        const own = { ...news, publishedAt: day + 'T15:00:00Z', ref: 'n1', fetchedAt: now };
        const f = buildWhyFacts('NVDA', rows(2).NVDA, null, [], null, movePeer('NVDA'), rows(2), now)!;
        const facts = buildMoveFacts(f, now, [own]);
        const good = { at: now - 60_000, facts, prompts: PROMPTS, status: 'ai', line, writer: { raw: '{}' }, review: { raw: '{}' }, cited: facts.articles };
        const other = { ...article('Nvidia opens new office', 'Reuters', day + 'T15:30:00Z'), ref: 'n2', fetchedAt: now };
        cache.set(moveNewsKey('NVDA'), [other]);
        for (const [change, prev, kept] of [[2, good, true], [-2, good, false], [0.3, good, false], [2, { ...good, facts: { ...facts, session: 'pre' } }, false], [2, { ...good, facts: { ...facts, date: '2026-12-18' } }, false]] as const) {
            cache.set(moveKey('NVDA', day), prev);
            await (await prepareMoveBatch(['NVDA'], rows(change), now, null, null, new Map()))('NVDA');
            const doc = cache.get(moveKey('NVDA', day));
            assert.equal(doc.status, kept ? 'ai' : 'none', String(change));
            if (kept) { assert.equal(doc.line.en, line.en); assert.equal(doc.at, now); assert.equal(doc.cited[0].title, news.title); }
        }
    } finally { Date.now = orig; }
});

test('AMZN: neither numbers nor counterparties may be stitched across contracts', () => {
    const a = article('Amazon (NASDAQ: AMZN) Stock Climbs 1.5% on Vistra and X-energy Nuclear Deal', 'kalkine.com');
    const b = article('Amazon Stock Rises as It Locks In 1,872 MW of Nuclear Power', 'TradingView');
    const patch = { evidence: [1,2], en: 'Amazon rose after signing a 20-year, 1,872 MW nuclear power deal with Vistra and X-energy.',
        ko: '아마존은 비스트라·엑스에너지와 20년, 1,872MW 규모 원자력 발전 계약을 맺은 뒤 주가가 올랐습니다.',
        ja: 'アマゾンは、ビストラおよびX-energyと20年・1,872MWの原子力発電契約を結んだことを受けて上昇しました。' };
    assert.equal(reason(make([a,b], 1.98, 'AMZN'), patch), 'number');
    assert.equal(reason(make([article('Amazon rises on 20-year, 1,872 MW nuclear deal with Vistra'),a], 2, 'AMZN'), patch), 'mixed-parties');
    assert.equal(reviewFailure(JSON.stringify({ ...review, one_event: false })), 'review-one_event');
});

test('only an exact translation of the lead dollar amount or share count passes', () => {
    const deal = make([article(news.title + ' for $1 Billion')]);
    const priced = {
        en: 'Nvidia shares rose after winning a $1 billion supply contract with Zenith.',
        ko: '엔비디아는 제니스와 10억 달러 규모의 공급 계약을 맺은 뒤 주가가 올랐습니다.',
        ja: 'エヌビディアはゼニスとの10億ドルの供給契約を受けて株価が上昇しました。',
    };
    assert.equal(reason(deal, priced), 'pass');
    for (const patch of [
        { ko: priced.ko.replace('10억', '11억') }, { ja: priced.ja.replace('10億', '9億') },
        { ja: priced.ja.replace('ドル', '円') }, { ko: priced.ko.replace('달러', '주') },
        { ko: line.ko }, { en: priced.en.replace('$1', '$11') }, { en: priced.en.replace('$1 billion', '1 billion shares') },
        { ko: priced.ko.replace('공급', '3년 공급') },
    ]) assert.equal(reason(deal, { ...priced, ...patch }), 'number');
    // 단위 없이 쓴 달러(«$50,000» = 5만 달러) — 12/31 MSTR
    const btc = make([article('Strategy Stock Surges as Bitcoin Rebounds Above $50,000', 'Benzinga')], 2.69, 'MSTR');
    const coin = {
        en: 'Strategy rose as bitcoin rebounded above $50,000.', ko: '스트래티지 주가는 비트코인이 5만 달러 위로 반등하면서 올랐습니다.',
        ja: 'ストラテジーの株価は、ビットコインが5万ドルを上回って反発したことを受けて上昇しました。',
    };
    assert.equal(reason(btc, coin), 'pass');
    for (const patch of [{ ko: coin.ko.replace('5만', '6만') }, { ja: coin.ja.replace('5万', '50万') }, { en: coin.en.replace('$50,000', '$500,000') }, { ko: coin.ko.replace('달러', '원') }])
        assert.equal(reason(btc, { ...coin, ...patch }), 'number');
    const resale = article('IonQ sinks after registering 3.45 million shares for resale');
    const shares = {
        en: 'IonQ shares fell after the company registered 3.45 million shares for resale.',
        ko: '아이온큐는 재매각을 위해 주식 345만 주를 등록한 뒤 주가가 하락했습니다.',
        ja: 'アイオンキューは再売却のために345万株を登録した後、株価が下落しました。',
    };
    const f = make([resale], -4, 'IONQ');
    assert.equal(reason(f, shares), 'pass');
    assert.equal(reason(f, { ...shares, ja: shares.ja.replace('345万', '346万') }), 'number');
    assert.equal(reason(make([article('IonQ falls after resale filing'), resale], -4, 'IONQ'), { ...shares, evidence: [1, 2] }), 'number');
    assert.equal(reason(make([article(resale.title.replace('sinks', 'sinks 4%'))], -4, 'IONQ'),
        { ...shares, en: shares.en.replace('fell', 'fell 4%') }), 'number');
});

test('a legal suffix can name the stock, but another technology company cannot name its sector', async () => {
    const a = article('Strategy Inc Climbs As Bitcoin Rebounds', 'Independent');
    const b = article('Strategy Stock Rises With Bitcoin', 'Benzinga');
    const f = make([a, b], 4, 'MSTR');
    assert.equal(moveDirection('MSTR', a.title, 4, 'company'), true);
    assert.equal(moveDirection('MSTR', a.title, -4, 'company'), false);
    assert.equal(moveDirection('MSTR', 'Strategy Inc sales climb as Bitcoin rebounds', 4, 'company'), false);
    assert.equal(moveDirection('MSTR', 'Supplier to Strategy Inc climbs as Bitcoin rebounds', 4, 'company'), false);
    const inputs: any[] = [];
    const d = await decideMove(f, at, memoryStore(), claim, async (_, input) => {
        inputs.push(input);
        return { raw: JSON.stringify({ cause: 'none', evidence: [], en: '', ko: '', ja: '' }) };
    });
    assert.equal(d.status, 'none');
    assert.deepEqual(inputs[1].stated, [1]);
    assert.equal(inputs.length, 2);
    for (const t of ['RGTI', 'DDOG']) {
        assert.equal(moveDirection(t, 'Marvell Technology shares fell after a House vote', -5, 'sector'), false);
        assert.equal(moveDirection(t, 'Technology shares fell after a House vote', -5, 'sector'), true);
    }
    assert.deepEqual(publisher(article('Title', '24/7 Wall Street')), publisher(article('Title', '247wallst.com')));
    assert.equal(publisher({ ...article('Title', '24/7 Wall Street'), host: '247wallst.com.invalid' }).trusted, false);
    assert.equal(publisher(article('Title', 'Quiver Quantitative')).trusted, false);
});

test('large moves focus the existing form retry on the trusted lead, still require review and daily slots', async () => {
    const f = { ...make([news], 3), articles: [article('Nvidia wins a contract for $5 million'), news] };
    const good = JSON.stringify({ ...line, evidence: [2] });
    const number = JSON.stringify({ ...line, evidence: [1, 2], en: line.en.replace('a supply', 'a $5 million supply') });
    const style = JSON.stringify({ ...line, evidence: [2], ja: line.ja + '株価が上昇しました。' });
    const run = async (raw: string, facts = f, correction = good, slots = 3) => {
        cache.clear(); claims.clear();
        const inputs: any[] = [];
        let used = MOVE_CAP - slots;
        const r = await decideMove(facts, at, { incrByFloat: async (_, n) => used += n }, claim, async (system, input) => {
            inputs.push({ system, ...input });
            return { raw: system === REVIEW_SYSTEM ? JSON.stringify(review) : inputs.length === 1 ? raw : correction };
        });
        return { r, inputs };
    };
    for (const raw of [number, style]) {
        const { r, inputs } = await run(raw);
        assert.equal(r.status, 'ai');
        assert.deepEqual(inputs.map(x => x.system), [MOVE_SYSTEM, MOVE_SYSTEM, REVIEW_SYSTEM]);
        assert.equal(inputs[1].focus, 2);
        assert.equal(inputs[1].rejected, raw);
        assert.deepEqual(inputs[2].titles, [news.title]);
        const failed = await run(raw, f, raw);
        assert.equal(failed.inputs.length, 2);
        assert.equal(failed.r.status, 'none');
    }
    assert.equal((await run(number, { ...f, change: 2.99 })).inputs[1].focus, undefined);
    const capped = await run(number, f, good, 2);
    assert.ok(capped.r.status === 'none' && capped.r.reason === 'cap');
    const weak = { ...f, articles: [f.articles[0], { ...news, source: 'Quiver Quantitative' }] };
    assert.equal((await run(number, weak)).inputs[1].focus, undefined);
    const rejected = await run(good, weak);
    assert.ok(rejected.r.status === 'none' && rejected.r.reason === 'publisher');
    assert.equal(rejected.inputs.length, 1);
});

test('SMCI: each language independently blocked below five percent, even if title exaggerates', () => {
    const a = article('Super Micro Computer (NASDAQ:SMCI) Soars On A Dense Flash Server For AI Storage');
    const f = make([a], 1.5, 'SMCI');
    for (const patch of [{ en: 'Super Micro soared on a dense flash server for AI storage.' },
        { ko: '슈퍼마이크로는 AI 스토리지용 고밀도 플래시 서버를 내놓으면서 주가가 급등했습니다.' },
        { ja: 'スーパーマイクロは、AIストレージ向けの高密度フラッシュサーバーを発表したことを受けて急騰しました。' }]) {
        assert.equal(reason(f, patch), 'magnitude');
    }
    assert.equal(reason(make([news], 5), { en: line.en.replace('rose', 'soared') }), 'pass');
    assert.equal(reason(make([news], -4.99), { ko: '주가가 폭락했습니다.' }), 'magnitude');
});

test('ARM, COST, V: reported figures require real, timely actuals and a stock subject', () => {
    for (const [t, title] of [
        ['ARM', 'Arm Holdings Q2FY27 Results: Revenue up 27% to $1.44bn, beats estimates'],
        ['COST', 'Costco’s fiscal first-quarter sales rose 12.7%,...'],
        ['V', 'Visa Powers Higher After Earnings Beat; Stock Primed For Agentic Payments'],
    ]) {
        assert.equal(reason(make([article(title)], 2, t), { en: 'Visa rose after an earnings beat as reported by the company yesterday.' }), 'earnings');
        assert.equal(moveDirection(t, title, 1, 'company'), t === 'V');
    }
    const actual = { date: day, etTime: '08:01:02', epsActual: 0 };
    assert.equal(releaseTime(actual as any), Date.parse(day + 'T13:01:02Z'));
    for (const patch of [{ etTime: 'AMC' }, { etTime: undefined }, { epsActual: null }, { dateFrom: '2026-12-18' }])
        assert.equal(releaseTime({ ...actual, ...patch } as any), null);
    const v = article('Visa Powers Higher After Earnings Beat; Stock Primed For Agentic Payments');
    for (const [time, pass] of [['2026-12-18T21:05Z', true], ['2026-12-18T20:59Z', false], ['2026-12-19T01:00Z', false],
        [day + 'T08:59Z', false], [day + 'T13:00Z', true], [day + 'T19:31Z', false], [day + 'T21:05Z', false]] as const) {
        assert.equal(reason(make([v], 2, 'V', at, [Date.parse(time)])) === 'pass', pass, time);
    }
});

test('single weak outlet, aliases, a second unrelated event, independent corroboration', () => {
    for (const [t, source, title] of [
        ['MSFT', 'kalkine.com', 'Microsoft (NASDAQ: MSFT) Stock Rises 1.8% on Top 2027 Software Pick Calls'],
        ['GOOGL', 'PrimeXBT', 'Alphabet Rises 2.89% as Investors Welcome Gemini Helium AI Model'],
        ['COIN', 'Traders Union', 'Coinbase partners with Kakao Pay on Korean won stablecoin business as stock rises 4.7%'],
        ['ABBV', 'Blockonomi', 'AbbVie (ABBV) Stock: Advances on $2.2 Billion Drug Deal After Trial Shows 22.24% Weight Loss'],
    ]) assert.equal(reason(make([article(title, source)], 2, t)), 'publisher', t);
    const a = { ...news, source: 'kalkine.com' };
    assert.equal(reason(make([a, article('Nvidia wins Zenith supply contract', 'Kalkine Media')]), { evidence: [1,2] }), 'publisher');
    assert.equal(reason(make([a, article('Nvidia gains after factory opening', 'Another')]), { evidence: [1,2] }), 'unrelated-citation');
    assert.equal(reason(make([a,article('Nvidia signs Zenith contract', 'Newswire')]), { evidence: [1,2] }), 'pass');
    assert.equal(publisher({ ...news, host: 'fake.reuters.com.invalid' }).trusted, false);
    assert.equal(publisher({ ...news, host: 'ca.finance.yahoo.com' }).trusted, true);
});

test('new subjects, negation, wrong direction and sector counterexamples, priority over recency', () => {
    for (const title of ['Nvidia supplier rises on a new plant', 'Nvidia may rise on a patent', 'Nvidia revenue rose after a merger',
        'Nvidia fell while Tesla shares rose', 'Nvidia shares did not rise after a launch', 'Nvidia supplier signs a deal as stock rises'])
        assert.equal(moveDirection('NVDA', title, 1, 'company'), false, title);
    assert.equal(moveDirection('TSLA', 'Tesla Stocks Rise 2.82% as Seaport Lifts Its Target to $483', 4.6, 'company'), true);
    assert.equal(moveDirection('LLY', "Eli Lilly Stocks Fall 2.26% as Novo's Glemway Approval Opens a New Obesity Front", -1, 'company'), true);
    assert.equal(moveDirection('RKLB', 'Rocket Lab completes first launch under largest contract as stock rises 2.9%', 1, 'company'), true);
    assert.equal(moveDirection('RGTI', 'Quantum stocks rally after a laboratory announces a breakthrough', 2, 'sector'), true);
    for (const title of ['Quantum stocks rally', 'Quantum stocks fall after a new law', 'Tesla shares rise after Rigetti deal',
        'Bank stocks rise after a Rigetti deal']) assert.equal(moveDirection('RGTI', title, 2, 'sector'), false, title);
    const group = article('Chip stocks rise after a tax credit is extended');
    assert.equal(make([group]).articles.length, 0);
    assert.equal(reason(make([group, article('Nvidia announces a meeting')]), { cause: 'sector' }), 'pass');
    const f = make([...Array.from({ length: 35 }, (_, i) => article('Nvidia hosts conference ' + i, 'AP', day + 'T20:00Z')),news,news]);
    assert.equal(f.articles.length, 30);
    assert.equal(f.articles[0], news);
});

test('strict JSON, exact numeric tokens, advice, forecasts, repair and all six review gates', () => {
    const f = make();
    assert.equal(reason(f), 'pass');
    for (const patch of [{ evidence: [] }, { evidence: [2] }, { evidence: [1,1] }, { evidence: ['1'] },
        { cause: 'market' }, { en: 'Short.' }, { en: 'x'.repeat(175) }, { ko: '감마 콜월 매수 추천' },
        { ja: '買い推奨です。' }, { en: 'Investors should buy shares.' }, { ko: '주가가 오를 전망입니다.' },
        { en: line.en + ' 2026' }, { ja: '가짜' }, { extra: true }]) assert.notEqual(reason(f, patch), 'pass');
    assert.equal(reason(make([article(news.title + ' for $120 million')]), { en: line.en.replace('Zenith', 'Zenith for $12 million') }), 'number');
    const fixed = checkMove(JSON.stringify({ ...line, ja: '解ヘッジで株価が上昇しました。' }), f);
    assert.ok(fixed.ok && fixed.line.ja.includes('ディーラーのヘッジ'));
    for (const key of Object.keys(review).filter(k => k !== 'reason')) {
        for (const v of [false, undefined, 'true']) assert.ok(reviewFailure(JSON.stringify({ ...review, [key]: v })));
    }
    assert.ok(reviewFailure('invalid'));
});

test('single owner, two charged calls, no leakage to reviewer, stable on magnitude/peer changes and removal', async () => {
    const store = memoryStore();
    const calls: string[] = [];
    const model = async (system: string, input: any) => {
        calls.push(system);
        if (system === REVIEW_SYSTEM) assert.deepEqual(input, { measured: { stock: 'NVDA rose', session: 'reg', group: 'chip and semiconductor stocks, which NVDA belongs to, rose' }, cause: 'company', session_date: day, previous_close: new Date('2026-12-18T21:00:00Z'), titles: [news.title], earlier: [], en: line.en, ko: line.ko, ja: line.ja });
        else {
            assert.equal(system, MOVE_SYSTEM);
            assert.equal(input.headlines[0].id, 1);
            assert.equal(input.moved, 'NVDA ROSE');
            assert.equal(input.choices, undefined);
        }
        return { raw: JSON.stringify(system === MOVE_SYSTEM ? line : review) };
    };
    const f = { ...make(), session: 'reg' as const };
    const run = (x: typeof f | ReturnType<typeof make>) => decideMove(x, at, store, claim, model);
    for (const x of [{ ...f, ticker: 'SPY' }, { ...f, ticker: 'XLC' }, { ...f, change: -0.6999 }, make([])]) {
        assert.equal((await run(x)).status, 'none');
    }
    assert.equal(calls.length, 0);
    await Promise.all([run(f), run(f)]);
    const saved = await run({ ...f, change: 3, market: -2, sector: null, end: at + 1 });
    assert.equal(saved.status, 'ai');
    assert.equal(saved.cited[0].title, news.title);
    assert.ok(saved.writer && saved.review);
    assert.deepEqual(calls, [MOVE_SYSTEM, REVIEW_SYSTEM]);
    const more = { ...f, articles: [news, article('Nvidia opens new factory')] };
    await run(more);
    assert.equal(calls.length, 4);
    await run({ ...more, change: -1 });
    assert.equal(calls.length, 5);
    await run({ ...f, session: 'closed' });
    assert.equal(calls.length, 7);
    assert.equal(Number(store.data.get('wl-ai:move-count:v2:' + day)), 7);
    cache.set(moveKey('NVDA', day), { prompts: PROMPTS, ...saved, facts: more });
    await run({ ...more, articles: [more.articles[1]] });
    assert.equal(calls.length, 7);
});

test('daily slots including review, fail closed on storage, rejection and both model faults', async () => {
    assert.ok(MOVE_CAP_OPEN < MOVE_CAP && MOVE_CAP <= 2600);
    const C = MOVE_CAP_OPEN;
    const f = { ...make(), session: 'reg' as const };
    let calls = 0;
    async function run(start: number | null, fault = '') {
        cache.clear(); claims.clear(); calls = 0;
        const store = { incrByFloat: async () => start === null ? null : ++start };
        return decideMove(f, at, store, claim, async system => {
            calls++;
            if (fault === (system === MOVE_SYSTEM ? 'writer' : 'review')) throw Error();
            return { raw: JSON.stringify(system === MOVE_SYSTEM ? line : { ...review, supported: fault !== 'reject' }) };
        });
    }
    for (const [start, n] of [[C - 2,2], [C - 1,1], [C,0], [null,0]] as const) {
        const r = await run(start);
        assert.equal(calls, n);
        assert.equal(r.status, n === 2 ? 'ai' : 'none');
        if (n === 1) assert.ok(r.writer && !r.review && !('line' in r));
    }
    for (const fault of ['writer','review','reject']) {
        const r = await run(0, fault);
        assert.ok(r.status === 'none' && !('line' in r));
        if (fault === 'reject') assert.ok(r.writer && r.review && r.cited.length);
    }
    failRead = true;
    assert.equal((await run(0)).status, 'none');
    assert.equal(calls, 0);
    failRead = false;
    failWrite = true;
    assert.equal((await run(0)).status, 'none');
    assert.equal((await decideMove(f, at, memoryStore(), claim, async () => assert.fail())).status, 'none');
    assert.equal((await decideMove(f, at, memoryStore(), async () => { throw Error(); }, async () => assert.fail())).status, 'none');
});

test('이유가 적힌 기사가 있는데 «없음»이면 그 번호를 짚어 한 번 더 묻고, 검토가 지적하면 한 번 고쳐 다시 검토한다', async () => {
    const store = { incrByFloat: async () => 1 };
    const f = make();
    const empty = JSON.stringify({ cause: 'none', evidence: [], en: '', ko: '', ja: '' });
    const run = async (answers: string[], facts = f) => {
        cache.clear(); claims.clear();
        const asked: any[] = [];
        const d = await decideMove(facts, at, store, claim, async (system: string, input: any) => {
            asked.push({ kind: system === MOVE_SYSTEM ? 'w' : 'r', ...input });
            return { raw: answers.shift()! };
        });
        return { d, asked, left: answers.length };
    };
    const good = JSON.stringify(line), pass = JSON.stringify(review), bad = JSON.stringify({ ...review, one_event: false, reason: '두 사건을 섞음' });
    let r = await run([empty, good, pass]);
    assert.equal(r.d.status, 'ai');
    assert.deepEqual(r.asked[1].stated, [1]);
    r = await run([empty, empty]);
    assert.ok(r.d.status === 'none' && r.d.reason === 'writer-none');
    assert.equal(r.asked.length, 2);
    r = await run([empty], make([article('Nvidia opens new factory')]));   // 등락과 원인을 말한 기사가 없으면 다시 묻지 않는다
    assert.deepEqual([r.d.status, r.asked.length], ['none', 1]);
    // 등락을 말하지 않는 제목을 골라 떨어지면, 등락과 원인을 함께 말한 기사 번호를 짚어 한 번 더 묻는다
    const wrong = [article('Erste upgrades Nvidia to Buy on AI chip forecast'), ...make().articles];
    const at2 = make(wrong), cite = (n: number) => JSON.stringify({ ...line, cause: 'company', evidence: [n] });
    const other = 1 + at2.articles.findIndex(x => x.title === wrong[0].title);
    r = await run([cite(other), cite(3 - other), pass], at2);
    assert.deepEqual([r.d.status, r.asked.map(x => x.kind).join('')], ['ai', 'wwr']);
    assert.deepEqual(r.asked[1].stated, [3 - other]);
    r = await run([cite(other), cite(other)], at2);
    assert.ok(r.d.status === 'none' && r.d.reason === 'subject-direction' && r.asked.length === 2);
    r = await run([cite(1)], make([wrong[0]]));
    assert.deepEqual([r.d.status, r.asked.length], ['none', 1]);
    // 심사 답에 칸이 빠지면 판정이 아니다 — 같은 질문을 한 번만 더 하고, 또 빠지면 싣지 않는다
    const { one_event: _, ...missing } = review, partial = JSON.stringify(missing);
    r = await run([good, partial, pass]);
    assert.deepEqual([r.d.status, r.asked.map(x => x.kind).join('')], ['ai', 'wrr']);
    assert.deepEqual(r.asked[2], r.asked[1]);
    r = await run([good, partial, partial]);
    assert.ok(r.d.status === 'none' && r.d.reason === 'review-schema' && r.asked.length === 3);
    r = await run([good, partial, bad, empty]);
    assert.deepEqual([r.d.status, r.left], ['none', 0]);
    r = await run([good, bad, good, pass]);
    assert.deepEqual([r.d.status, r.asked.map((x: any) => x.kind).join('')], ['ai', 'wrwr']);
    assert.match(r.asked[2].fix, /두 사건을 섞음/);
    for (const again of [[good, bad, good, bad], [good, bad, empty]]) {
        r = await run([...again]);
        assert.deepEqual([r.d.status, r.left, 'line' in r.d], ['none', 0, false]);   // 두 번째 지적이면 끝 — 더 묻지 않는다
    }
});

test('한도에 걸려 못 물은 것은 답이 아니다 — 마감 몫은 따로 있고 다음 회차에 다시 묻는다', async () => {
    cache.clear(); claims.clear();
    let used = MOVE_CAP_OPEN, calls = 0;
    const store = { incrByFloat: async (_: string, by: number) => used += by };
    const model = async (system: string) => { calls++; return { raw: JSON.stringify(system === MOVE_SYSTEM ? line : review) }; };
    const open = { ...make(), session: 'reg' as const };
    const capped = await decideMove(open, at, store, claim, model);
    assert.ok(capped.status === 'none' && capped.reason === 'cap');
    assert.equal(used, MOVE_CAP_OPEN);   // 거절된 요청은 세지 않는다
    assert.equal((await decideMove({ ...open, session: 'closed' }, at, store, claim, model)).status, 'ai');   // 마감 몫
    assert.equal(calls, 2);
    used = 0;
    assert.equal((await decideMove(open, at, store, claim, model)).status, 'ai');   // 저장된 «cap» 은 다시 묻는다
    assert.equal(calls, 4);
    await decideMove(open, at + 3600_000, store, claim, model);
    assert.equal(calls, 4);   // 답이 생기면 다시 묻지 않는다
});

test('dry ladder uses only one provider, including invalid JSON', async () => {
    let calls = 0;
    await assert.rejects(callMoveModel(MOVE_SYSTEM, {}, true, {
        store: memoryStore(), now: () => at, anthropicKey: () => 'fixture', openaiKey: () => 'fixture', hasAws: () => true,
        callAnthropic: async () => {
            calls++;
            return { modelUsed: 'mock', parsed: { text: 'not json', stopReason: 'end_turn', refusalCategory: null,
                hadThinking: false, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } };
        },
        callOpenAI: async () => assert.fail(), callBedrock55: async () => assert.fail(),
    }));
    assert.equal(calls, 1);
});

test('cold RSS, freshness, per-symbol cooldown and two concurrent feeds', async () => {
    let active = 0, peak = 0;
    const calls: string[] = [];
    const feed = async (tag: string, url: string) => {
        calls.push(tag);
        assert.match(url, /^https:\/\/(?:feeds\.finance\.yahoo\.com|news\.google\.com)\//);
        peak = Math.max(peak, ++active);
        await new Promise(r => setTimeout(r, 2));
        active--;
        return [{ url: 'https://example.invalid/a', title: news.title, sourceHost: 'reuters.com',
            publisher: { name: 'Reuters' }, published_utc: news.publishedAt }];
    };
    await Promise.all(['NVDA','AMD','AAPL','TSLA'].map(t => refreshMoveNews(t, [], at, feed)));
    assert.equal(peak, 2);
    assert.equal(calls.length, 4);
    const old = cache.get(moveNewsKey('NVDA'));
    assert.equal(old.length, 1);
    await refreshMoveNews('NVDA', [], at + 1, feed);
    claims.clear();
    await refreshMoveNews('NVDA', old, at + 1800000, feed);
    assert.equal(calls.length, 4);
    await refreshMoveNews('NVDA', old, at + 1800001, feed);
    assert.equal(calls.length, 6);
});

test('off by default, corrected archive, closed cash quote, mget-visible none and failed write', async () => {
    const orig = Date.now;
    Date.now = () => at;
    try {
        const { generateLines, readLines } = require('../src/services/watchlistAiLineService');
        const material = { title: news.title, source: news.source, url: 'https://example.invalid/article', ms: Date.parse(news.publishedAt) };
        for (const val of [undefined, 0, 'true', 2]) assert.equal(moveEnabled(val), false);
        cache.set('wl-ai:move-shadow:v1', 1);
        await retainMoveNews('NVDA', [material]);
        assert.equal(cache.has(moveNewsKey('NVDA')), false);
        cache.set(MOVE_SWITCH, 1);
        await retainMoveNews('NVDA', [material]);
        await retainMoveNews('NVDA', [{ ...material, ms: at - 1 }]);
        assert.equal(cache.get(moveNewsKey('NVDA')).length, 1);
        await generateLines([], { whyTickers: ['NVDA'] });
        const [doc] = await mget([moveKey('NVDA',day)]);
        assert.equal(doc.status, 'none');
        assert.equal(doc.reason, 'no-title');
        assert.equal(doc.line, undefined);
        assert.equal(doc.facts.change, 2);
        assert.equal(doc.facts.sector.symbol, 'SMH');
        assert.ok((await readLines(['NVDA'], 'ko', at)).moveUntil.NVDA > at);
        failRead = true;
        const run = await prepareMoveBatch(['NVDA'], { NVDA: row(1) }, at, null, null, new Map());
        await run('NVDA');
        assert.equal(cache.get(moveKey('NVDA',day)).reason, 'storage');
        failWrite = true;
        await assert.rejects(run('NVDA'), /move-write/);
    } finally { Date.now = orig; }
});

test('previous trading day actual retained when rolling calendar has dropped it', async () => {
    const orig = Date.now;
    try {
        const prev = '2026-12-18', close = Date.parse(prev + 'T22:00Z');
        Date.now = () => close;
        const calendar = { generatedAt: new Date(close).toISOString(), rows: [{ ticker: 'NVDA', date: prev, etTime: '16:05', epsActual: 1 } as any] };
        await prepareMoveBatch(['NVDA'], { NVDA: row(1) }, close, null, calendar, new Map());
        Date.now = () => at;
        const run = await prepareMoveBatch(['NVDA'], { NVDA: row(0.69) }, at, null, null, new Map());
        await run('NVDA');
        const doc = cache.get(moveKey('NVDA',day));
        assert.equal(doc.reason, 'small');
        assert.equal(doc.facts.releaseAt, Date.parse(prev + 'T21:05Z'));
    } finally { Date.now = orig; }
});

test('shadow switch preserves public response bytes and separate line and public move reads', async () => {
    const orig = Date.now;
    Date.now = () => at;
    try {
        const { GET } = require('../src/app/api/watchlist/ai-line/route');
        const { whyKey } = require('../src/services/watchlistWhyShadow');
        cache.set(moveKey('NVDA',day), { status: 'ai', line: { ...line, en: 'PRIVATE' } });
        for (const flag of [undefined, 1]) for (const loc of ['en','ko','ja']) {
            cache.set('wl-ai:v2', flag);
            cache.set(whyKey(loc,'NVDA',day), { ticker: 'NVDA', day, loc, at, retryAt: at + 20000, status: 'ai', line: { text: 'current', until: at + 20000 } });
            const read = async (enabled: number) => {
                cache.set(MOVE_SWITCH, enabled);
                reads.length = 0;
                const response = await GET(new Request('http://local/?t=NVDA,AMD&loc=' + loc));
                assert.equal(reads.length, 3);   // 줄 · 공개 이유 · 이유 없는 종목의 실측 비교
                assert.ok(reads.some(keys => keys.includes('wlai:off') && keys.includes(MOVE_SWITCH)));
                assert.deepEqual(reads.find(keys => keys.includes('wl-ai:move-public:v1')),
                    ['wl-ai:move-public:v1', moveKey('NVDA', day), moveKey('AMD', day)]);
                assert.equal(response.status, 200);
                return Buffer.from(await response.arrayBuffer());
            };
            const off = await read(0), on = await read(1);
            assert.deepEqual(on, off);
            assert.equal(on.includes('PRIVATE'), false);
            assert.equal(on.includes('current'), !!flag);
        }
        assert.equal(background.length, 12);
        assert.equal(claims.size, 0);
    } finally { Date.now = orig; }
});

test('approved audit can be read by ticker via the common cache, and writer none never reaches review', async () => {
    const orig = Date.now;
    Date.now = () => at;
    try {
        const store = memoryStore();
        const keep = await decideMove(make(), at, store, claim, async system =>
            ({ raw: JSON.stringify(system === MOVE_SYSTEM ? line : review) }));
        assert.equal(keep.status, 'ai');
        cache.set(moveNewsKey('NVDA'), [{ ...news, fetchedAt: at, ref: 'n' }]);
        const run = await prepareMoveBatch(['NVDA'], { NVDA: row(2) }, at, null, null, new Map());
        await run('NVDA');
        const [doc] = await mget(['wl-ai:move:v2:2026-12-21:NVDA']);
        assert.equal(doc.line.en, line.en);
        assert.deepEqual(JSON.parse(doc.writer.raw), line);
        assert.deepEqual(JSON.parse(doc.review.raw), review);
        assert.equal(doc.cited[0].publishedAt, news.publishedAt);
        assert.equal(doc.cited[0].source, news.source);
        assert.equal(doc.facts.ticker, 'NVDA');
        const no = await decideMove(make([article('Nvidia hosts investor meeting')]), at, store, claim, async system => {
            assert.equal(system, MOVE_SYSTEM);
            return { raw: JSON.stringify({ cause: 'none', evidence: [], ko: '', ja: '', en: '' }) };
        });
        assert.ok(no.status === 'none' && no.reason === 'writer-none' && no.review === null && !('line' in no));
    } finally { Date.now = orig; }
});

test('a side detail in a second sentence is dropped, and the auditor learns the stock\'s group', async () => {
    const f = { ...make(undefined, -4, 'TSM'), articles: [article('Chip stocks fell after the House passed the Export Controls Modernization Act')], sector: { symbol: 'SMH', change: -4.7 } };
    const two = JSON.stringify({ cause: 'sector', evidence: [1],
        en: 'TSMC fell with chip stocks after the U.S. House passed the Export Controls Modernization Act, which hit chipmakers hardest.',
        ko: 'TSMC는 하원이 수출통제현대화법을 통과시킨 뒤 반도체주와 함께 하락했습니다. 반도체 제조사의 타격이 가장 컸습니다.',
        ja: 'TSMCは、下院が輸出管理現代化法を可決したことを受け、半導体株とともに下落しました。半導体メーカーへの打撃が最も大きかったです。' });
    const c = checkMove(two, f);
    assert.ok(c.ok, JSON.stringify(c));
    assert.equal(c.line.en, 'TSMC fell with chip stocks after the U.S. House passed the Export Controls Modernization Act.');
    assert.equal(c.line.ko, 'TSMC는 하원이 수출통제현대화법을 통과시킨 뒤 반도체주와 함께 하락했습니다.');
    const tail = JSON.parse(two);
    tail.en = tail.en.replace('which hit chipmakers hardest', 'tightening chip exports to China');
    tail.ko = tail.ko.replace('반도체 제조사의 타격이 가장 컸습니다', '중국 수출 규제가 강화된 데 따른 것입니다');
    assert.deepEqual(checkMove(JSON.stringify(tail), f), c);
    // 한 언어만 두 문장이면 뜻이 달라질 수 있어 그대로 떨어진다
    const one = checkMove(JSON.stringify({ ...JSON.parse(two), ja: c.line.ja }), f);
    assert.ok(!one.ok && one.reason === 'style');
    cache.clear(); claims.clear();
    let measured: any;
    await decideMove(f, at, memoryStore(), claim, async (system, input: any) => {
        if (system === REVIEW_SYSTEM) measured = input.measured;
        return { raw: system === REVIEW_SYSTEM ? JSON.stringify(review) : two };
    });
    assert.match(measured.group, /^chip and semiconductor stocks, which TSM belongs to, fell$/);
});

test('an unrelated second citation is dropped only when the lead is trusted', () => {
    const other = article('Applied Materials Stock Slides: What Is Happening Today?');
    const both = JSON.stringify({ ...line, evidence: [1, 2] });
    const c = checkMove(both, { ...make(), articles: [news, other] });
    assert.ok(c.ok && c.cited.length === 1 && c.line.evidence.join() === '1', JSON.stringify(c));
    const weak = checkMove(both, { ...make(), articles: [{ ...news, source: 'Quiver Quantitative' }, other] });
    assert.ok(!weak.ok);
});

test('an event the stock moved against is not a cause, and Korean stays free of Chinese characters', async () => {
    const f = make([article('Nvidia Stock Rises Despite Price Target Cut on AI Costs')]);
    assert.equal(reason(f, { en: 'Nvidia rose despite a price target cut over higher AI costs.', ko: '엔비디아는 AI 비용 부담에 따른 목표주가 하향에도 올랐습니다.', ja: 'エヌビディアは目標株価の引き下げにもかかわらず上昇しました。' }), 'no-cause');
    assert.equal(reason(make(), { ko: line.ko.replace('공급', '중국向 공급') }), 'style');
    cache.clear(); claims.clear();
    let names: any;
    await decideMove(make(), at, memoryStore(), claim, async (_, input: any) => { names ??= input.names; return { raw: JSON.stringify(line) }; });
    assert.equal(names.ko, '엔비디아');
});

// ── 당일 이유로 인정하는 기준 ──
test('a move over a month or on another weekday is not this session; today’s moves next to such words stay', () => {
    const d = '2026-12-23';   // Wednesday
    const spcx = "‘The Landlord of the AI Buildout,' Says Dan Ives of SpaceX. SPCX Has Surged 20% in a Month, and Starship's First Full Recovery Drove His Target Up to $250";
    for (const [t, title, change, ok] of [
        ['SPCX', spcx, 5.4, false],
        ['NVDA', 'Nvidia stock soars 187% this year on AI demand', 3, false],
        ['NVDA', 'Nvidia shares are up about 40% over the past six months as orders grow', 3, false],
        ['NVDA', 'Nvidia stock has jumped 11% in 7 trading days as regulators circle', 3, false],
        ['NVDA', 'Nvidia shares gain 30% year to date after record orders', 3, false],
        ['NVDA', 'Nvidia and AMD stocks plunged Tuesday after export vote', -3, false],
        ['NVDA', 'Nvidia shares fell on Tuesday after export vote', -3, false],
        ['NVDA', 'Nvidia shares fell Wednesday after export vote', -3, true],
        ['NVDA', 'Nvidia shares rise after Tuesday supply contract with Zenith', 3, true],
        ['NVDA', 'Nvidia stock falls after soaring 187% this year', -3, true],
        ['NVDA', 'Nvidia shares fall to lowest in two years after export vote', -3, true],
        ['NVDA', 'Nvidia shares fall for a second day as export curbs widen', -3, true],
        ['NVDA', 'Nvidia shares drop 4% on weak forecast for this quarter', -4, true],
    ] as const) assert.equal(moveDirection(t, title, change, 'company', d), ok, title);
    assert.equal(moveDirection('NVDA', 'Chip stocks have rallied 30% this quarter on AI spending', 3, 'sector', d), false);
    assert.equal(moveDirection('NVDA', 'Chip stocks rally after China lifts export limits', 3, 'sector', d), true);
});

test('five kinds of reason: month-long gain fails; same-day target raise, results after the close and a sector event pass', async () => {
    const run = async (title: string, patch: object, change = 3, ticker = 'NVDA', releases: number[] = [], extra: MoveArticle[] = []) => {
        cache.clear(); claims.clear();
        const f = make([article(title), ...extra], change, ticker, at, releases);
        const r = await decideMove(f, at, memoryStore(), async () => true, async system => ({ raw: JSON.stringify(system === MOVE_SYSTEM ? { ...line, ...patch } : review) }));
        return r.status === 'ai' ? 'pass' : r.reason;
    };
    const raised = { en: 'Nvidia rose after Morgan Stanley raised its price target on the stock.', ko: '엔비디아는 모건스탠리가 목표가를 올린 뒤 주가가 상승했습니다.', ja: 'エヌビディアは、モルガン・スタンレーが目標株価を引き上げた後に上昇しました。' };
    assert.equal(await run('SpaceX (NASDAQ: SPCX) praised by Dan Ives. SPCX Has Surged 20% in a Month, and Starship Recovery Drove His Target Up',
        { en: 'SpaceX rose after analyst Dan Ives raised his target, citing the Starship recovery.', ko: '스페이스X는 댄 아이브스가 스타십 회수를 이유로 목표가를 올린 뒤 상승했습니다.', ja: 'スペースXは、ダン・アイブス氏がスターシップの回収を理由に目標株価を引き上げた後に上昇しました。' }, 5.4, 'SPCX'), 'subject-direction');
    assert.equal(await run('Nvidia has gained 40% this year as Morgan Stanley raises price target', raised), 'subject-direction');
    assert.equal(await run('Nvidia shares rise after Morgan Stanley raises price target', raised), 'pass');
    assert.equal(await run('Nvidia shares rise after quarterly earnings beat estimates', { en: 'Nvidia rose after its quarterly earnings beat analyst estimates.', ko: '엔비디아는 분기 실적이 추정치를 웃돈 뒤 상승했습니다.', ja: 'エヌビディアは、四半期決算が予想を上回った後に上昇しました。' },
        3, 'NVDA', [Date.parse('2026-12-18T21:15:00Z')]), 'pass');
    assert.equal(await run('Chip stocks fall after House passes export controls bill', { cause: 'sector', en: 'Nvidia fell with chip stocks after the House passed an export controls bill.', ko: '엔비디아는 하원이 수출 통제 법안을 통과시킨 뒤 반도체주와 함께 하락했습니다.', ja: 'エヌビディアは、下院が輸出規制法案を可決した後、半導体株とともに下落しました。' },
        -3, 'NVDA', [], [article('Nvidia hosts investor meeting')]), 'pass');
});

test('news from before the previous close: repeats are dropped by rule, look-alikes reach the reviewer, and its verdict is final', async () => {
    const lead = article('Nvidia shares rise after Morgan Stanley raises price target on data center orders');
    const old = (title: string, publishedAt = '2026-12-18T15:00:00Z') => article(title, 'CNBC', publishedAt);
    const same = old('Morgan Stanley raises Nvidia price target, cites data center orders');
    assert.equal(alreadyReported(lead, [same], 'NVDA'), true);
    // A vote that was only scheduled, or a new figure, is a new stage and not a repeat.
    assert.equal(alreadyReported(article('House passes export controls bill, Nvidia falls'), [old('House to vote on export controls bill')], 'NVDA'), false);
    assert.equal(alreadyReported(article('Morgan Stanley raises Nvidia price target to $300 on orders'), [old('Morgan Stanley raises Nvidia price target to $250 on orders')], 'NVDA'), false);
    assert.equal(alreadyReported(news, [old('Nvidia shares rise')], 'NVDA'), false);
    const near = old('Analysts at Morgan Stanley lift target for Nvidia before holiday');
    assert.deepEqual(relatedEarlier(lead, [old('Nvidia opens new office'), near], 'NVDA').map(a => a.title), [near.title]);

    let asked: any, reviews = 0;
    const stale = await decideMove(make([lead]), at, memoryStore(), async () => true, async (system, input: any) => {
        if (system === MOVE_SYSTEM) return { raw: JSON.stringify(input.fix ? { cause: 'none', evidence: [], en: '', ko: '', ja: '' }
            : { ...line, en: 'Nvidia rose after Morgan Stanley raised its price target on the stock.', ko: '엔비디아는 모건스탠리가 목표가를 올린 뒤 상승했습니다.', ja: 'エヌビディアは、モルガン・スタンレーが目標株価を引き上げた後に上昇しました。' }) };
        asked = input; reviews++;
        return { raw: JSON.stringify({ ...review, fresh: false, reason: '전날 이미 보도됨' }) };
    }, [near]);
    assert.deepEqual([stale.status, (stale as { reason?: string }).reason, reviews], ['none', 'review-fresh', 1]);
    assert.deepEqual(asked.earlier, [{ title: near.title, publishedAt: near.publishedAt }]);
    assert.equal(new Date(asked.previous_close).toISOString(), '2026-12-18T21:00:00.000Z');
    assert.equal(reviewFailure(JSON.stringify({ ...review, today: false })), 'review-today');

    // The batch reads yesterday's digest, yesterday's candidates and the stock's own archive as "already public".
    const orig = Date.now; Date.now = () => at;
    try {
        for (const place of ['digest', 'candidates', 'archive', 'after-close']) {
            cache.clear(); claims.clear();
            const own = [{ ...lead, ref: 'r1', fetchedAt: at }];
            if (place === 'digest') cache.set('newsarchive:v1:2026-12-18', { items: [{ headline: same.title, source: 'CNBC', publishedAt: same.publishedAt }] });
            if (place === 'candidates') cache.set(moveKey('NVDA', '2026-12-18'), { facts: { articles: [same] } });
            if (place === 'archive') own.push({ ...same, ref: 'r2', fetchedAt: at });
            if (place === 'after-close') cache.set('newsarchive:v1:2026-12-18', { items: [{ headline: same.title, source: 'CNBC', publishedAt: '2026-12-18T21:30:00Z' }] });
            cache.set(moveNewsKey('NVDA'), own);
            cache.set('postmarket:cross-brief-v4:' + day, { date: day, guard: { ok: true }, reportEvidence: { news: [{ id: 'broken' }] } });
            await (await prepareMoveBatch(['NVDA'], { NVDA: row(2), SPY: row(0.5), SMH: row(1) }, at, null, null, new Map()))('NVDA');
            assert.notEqual(cache.get(moveKey('NVDA', day)).reason, 'storage');
            assert.equal(cache.get(moveKey('NVDA', day)).facts.articles.length, place === 'after-close' ? 1 : 0, place);
        }
    } finally { Date.now = orig; }
});

test('a sentence written under older instructions is replaced once the current ones have answered', async () => {
    const orig = Date.now; Date.now = () => at;
    try {
        const own = { ...news, ref: 'n1', fetchedAt: at };
        const facts = make([own]);
        const saved = { at: at - 60_000, facts, prompts: 'older', status: 'ai', line, writer: { raw: '{}' }, review: { raw: '{}' }, cited: facts.articles };
        cache.set(moveNewsKey('NVDA'), [own]);
        cache.set(moveKey('NVDA', day), saved);
        // The model cannot be reached here, so there is no new answer and the old sentence stays.
        await (await prepareMoveBatch(['NVDA'], { NVDA: row(2), SPY: row(0.5), SMH: row(1) }, at, null, null, new Map()))('NVDA');
        assert.equal(cache.get(moveKey('NVDA', day)).status, 'ai');
        // The current instructions already answered "none" for the same input.
        const key = [...cache.keys()].find(k => k.startsWith('wl-ai:move-result:v2:'))!;
        cache.set(key, { status: 'none', reason: 'review-today', writer: { raw: '{}' }, review: { raw: '{}' }, cited: facts.articles });
        cache.set(moveKey('NVDA', day), saved);
        await (await prepareMoveBatch(['NVDA'], { NVDA: row(2), SPY: row(0.5), SMH: row(1) }, at, null, null, new Map()))('NVDA');
        assert.equal(cache.get(moveKey('NVDA', day)).status, 'none');
    } finally { Date.now = orig; }
});

test('when the auditor rejects a headline, another one that states the cause gets a turn, and only one', async () => {
    const mixed = article('Nvidia stock rises 5% today and is up 20% in a week after a new supply agreement and another share purchase');
    const clean = article('Nvidia stock rises after a new supply agreement');
    const bad = { ...review, reason: '한 주 상승을 말한다', supported: false, today: false };
    const play = async (articles: ReturnType<typeof article>[], verdict: (title: string) => object) => {
        cache.clear(); claims.clear();
        const seen: any[] = [];
        const d = await decideMove({ ...make(), articles }, at, memoryStore(), claim, async (system, input: any) => {
            if (system === REVIEW_SYSTEM) { seen.push('audit:' + input.titles[0]); return { raw: JSON.stringify(verdict(input.titles[0])) }; }
            seen.push(input.headlines.map((h: any) => h.id + ':' + h.title));
            return { raw: JSON.stringify(line) };   // 늘 1번 제목을 고른다
        });
        return { d, seen };
    };
    const a = await play([mixed, clean], t => t === mixed.title ? bad : review);
    assert.equal(a.d.status, 'ai', JSON.stringify(a));
    assert.equal(a.d.cited[0].title, clean.title);
    assert.deepEqual(a.seen.at(-2), ['1:' + clean.title]);   // 탈락한 제목은 빠진 목록
    // 남은 제목도 심사에서 떨어지면 «없음»으로 끝난다
    const b = await play([mixed, clean], () => bad);
    assert.equal(b.d.status, 'none');
    assert.equal(b.seen.filter(x => typeof x === 'string').length, 3);
    // 원인을 말하는 다른 제목이 없으면 더 묻지 않는다
    const c = await play([mixed, article('Nvidia hosts investor meeting')], () => bad);
    assert.equal(c.d.status, 'none');
    assert.equal(c.seen.filter(x => typeof x === 'string').length, 2);
});

test('a stock that moved far more than its group did not move with the group', () => {
    const say = (en: string, ko: string, ja: string) => JSON.stringify({ cause: 'sector', evidence: [1], en, ko, ja });
    const truce = article('Tech stocks rise after the US-China trade truce was extended');
    const raw = say('Strategy rose with tech stocks after the US-China trade truce was extended.', '스트래티지는 미중 무역 휴전이 연장되면서 기술주와 함께 올랐습니다.', 'ストラテジーは、米中貿易休戦の延長を受けてハイテク株とともに上昇しました。');
    const f = (change: number, sector: number) => ({ ...make(undefined, change, 'MSTR'), articles: [truce], sector: { symbol: 'XLK', change: sector } });
    const gap = checkMove(raw, f(7.1, 1.1));
    assert.ok(!gap.ok && gap.reason === 'sector-gap', JSON.stringify(gap));
    for (const x of [f(7.1, 2), f(2, 0.3)]) { const c = checkMove(raw, x); assert.ok(c.ok, JSON.stringify(c)); }
});

test('a headline clause pasted with its capitals is not a sentence; a long proper name is', () => {
    const f = make([article('Nvidia Stock Climbs as Chipmaker Scores Crucial Court Victory')]);
    const ok = { en: 'Nvidia rose after the chipmaker scored a crucial court victory.', ko: '엔비디아는 중요한 법원 승소 소식에 올랐습니다.', ja: 'エヌビディアは重要な裁判で勝訴したことを受けて上昇しました。' };
    assert.equal(reason(f, { ...ok, en: 'Nvidia rose after Chipmaker Scores Crucial Court Victory, a court win.' }), 'style');
    assert.equal(checkMove(JSON.stringify({ ...line, ...ok }), f).ok, true);
    const act = { ...make(undefined, -4, 'TSM'), articles: [article('Chip stocks fell after the House passed the Export Controls Modernization Act')], sector: { symbol: 'SMH', change: -4.7 } };
    assert.equal(checkMove(JSON.stringify({ cause: 'sector', evidence: [1], en: 'TSMC fell with chip stocks after the House passed the Export Controls Modernization Act.', ko: 'TSMC는 하원이 수출통제현대화법을 통과시킨 뒤 반도체주와 함께 하락했습니다.', ja: 'TSMCは、下院が輸出管理現代化法を可決したことを受け、半導体株とともに下落しました。' }), act).ok, true);
});
