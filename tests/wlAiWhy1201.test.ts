import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildWhyFacts, checkWhy } from '../src/lib/ai/watchlistWhy';
import { withFreshTier } from '../src/lib/ai/freshTier';
import { memoryStore } from '../src/lib/ai/llmStore';
import { _resetLadderStateForTest, runLadder, A55_MODEL, A55S_MODEL, LADDER_PURPOSES } from '../src/lib/ai/llmLadder';

const at = Date.parse('2026-12-01T15:30:00Z');
const day = '2026-12-01';
const rt = { price: 101, changePct: 1, session: 'reg', levelsSource: 'structure', levelsChainDate: day, callWall: 105, maxPain: 100, putFloor: 95 };
const topic = { ko: '공급 계약 체결', en: 'a supply agreement', ja: '供給契約の締結' };
const article = { id: 'article', headline: 'NVDA signs a supply agreement', tickers: ['NVDA'], publishedAt: '2026-12-01T15:00:00Z',
    summaryKR: topic.ko, summaryEN: topic.en, summaryJP: topic.ja };
const facts = (patch = {}, items: unknown[] = [article], events: any[] = [], econ: any = null, peers = {}) =>
    buildWhyFacts('NVDA', { ...rt, ...patch }, { items } as any, events, econ, 'XLK', peers, at);
const select = (f: NonNullable<ReturnType<typeof facts>>, id: string | null, words: any = null) => checkWhy(JSON.stringify({ id, topic: words }), f);

test('세 언어 한 문장, 같은 종목·세션의 실제 근거와 확인된 동반 등락만 사용', () => {
    const f = facts()!;
    const c = select(f, 'news:article', topic);
    assert.deepEqual(c.reasons, []);
    for (const loc of ['ko','en','ja'] as const) {
        assert.match(c.lines![loc], /^NVDA/); assert.ok(c.lines![loc].includes('+1%')); assert.ok(c.lines![loc].includes(topic[loc]));
    }
    assert.equal(f.next, null);
    for (const patch of [{ id: '' }, { tickers: ['TSLA'] }, { publishedAt: '2026-12-01T08:59:59Z' }, { publishedAt: '2026-12-01T16:00:00Z' }]) {
        assert.equal(facts({}, [{ ...article, ...patch }])!.causes.length, 0);
    }
    assert.equal(facts({ missingFields: ['changePct'] }), null);
    assert.equal(facts({ session: 'pre', extendedPrice: 103, extendedChangePct: 2 }), null);
    assert.equal(facts({}, [], [], null, { SPY: { ...rt, changePct: -2 } })!.causes[0].id, 'peer:SPY');
    const peer = facts({}, [], [], null, { XLK: rt })!;
    assert.ok(select(peer, 'peer:XLK').lines!.en.includes('XLK'));
    assert.match(select(facts({}, [])!, null).lines!.ko, /뚜렷한 단일 원인/);
    assert.equal(select(f, 'news:other', topic).ok, false);
    assert.equal(select(f, null, topic).ok, false);
});

const tickerItem = { id: 1, headline: article.headline, published: '2026-12-01T12:00:00Z', url: 'https://example.invalid/nvda-supply', ko: '', ja: '' };
const tickerCache = { ticker: 'NVDA', items: [tickerItem] };

test('영어만 있는 종목 캐시와 다이제스트는 세 언어 topic의 근거가 된다', () => {
    const build = (cache: typeof tickerCache) => buildWhyFacts('NVDA', rt, null, [], null, null, {}, at, cache)!;
    const f = build(tickerCache);
    const id = f.causes[0].id;
    assert.match(id, /^ticker-news:/);
    assert.equal(build({ ...tickerCache, items: [{ ...tickerItem, id: 2 }] }).causes[0].id, id);
    assert.equal(build({ ...tickerCache, ticker: 'AMD' }).causes.length, 0);
    for (const patch of [{ url: '' }, { published: '' }, { published: '2026-12-01T16:00:00Z' }]) {
        assert.equal(build({ ...tickerCache, items: [{ ...tickerItem, ...patch }] }).causes.length, 0);
    }
    assert.deepEqual(select(f, id, topic).reasons, []);
    assert.ok(select(f, id, { ...topic, en: 'a new factory' }).reasons.includes('en:source'));
    assert.ok(select(f, id, { ...topic, ja: '供給契約が85%増加' }).reasons.includes('ja:number'));
    assert.ok(select(f, id, { ...topic, ko: '지금 매수하세요' }).reasons.includes('ko:advice-or-integrity'));
    assert.ok(select(f, id, { ...topic, ko: topic.en }).reasons.includes('ko:topic-language'));
    assert.equal(select(f, id, { en: topic.en, ko: topic.ko }).ok, false);
    const partial = facts({}, [{ ...article, summaryJP: '', summaryEN: '' }])!;
    assert.equal(select(partial, 'news:article', topic).ok, true);
    assert.ok(select(partial, 'news:article', { ...topic, ko: '공장 건설' }).reasons.includes('ko:source'));
    assert.equal(facts({}, [{ ...article, id: 'digest-0' }])!.causes.length, 0);
});

test('정규장·장전·직전 종가의 기사 창은 직전 거래일 시간외와 당일 장전을 포함하고 경계 밖을 제외한다', () => {
    const count = (publishedAt: string, now: string, session: string) => buildWhyFacts('NVDA',
        { ...rt, session, extendedPrice: 102, extendedChangePct: 2 }, { items: [{ ...article, publishedAt }] } as any,
        [], null, null, {}, Date.parse(now))!.causes.length;
    const pre = '2026-12-01T13:37:00Z', reg = '2026-12-01T15:30:00Z';
    for (const [now, session] of [[pre, 'pre'], [reg, 'reg']]) {
        for (const time of ['2026-11-30T21:00:00Z', '2026-12-01T00:59:59Z', '2026-12-01T09:00:00Z', pre]) assert.equal(count(time, now, session), 1);
        for (const time of ['2026-11-30T20:59:59Z', '2026-12-01T01:00:00Z', '2026-12-01T08:59:59Z', '2026-12-01T16:00:00Z', '2026-12-01', 'bad']) assert.equal(count(time, now, session), 0);
    }
    // Monday follows an early-close Friday. Do not treat the weekend as a continuous session.
    for (const [time, expected] of [['2026-11-27T18:00:00Z', 1], ['2026-11-27T17:59:59Z', 0], ['2026-11-29T19:00:00Z', 0]] as const)
        assert.equal(count(time, '2026-11-30T13:37:00Z', 'pre'), expected);
    assert.equal(count('2026-11-30T21:01:00Z', pre, 'closed'), 0);
    assert.equal(count('2026-11-30T20:59:00Z', pre, 'closed'), 1);
});

test('상대 강도는 같은 세션 FACTS의 두 ETF 수익률만 쓰며 강·약·보합을 구분한다', () => {
    const f = facts({}, [], [], null, { XLK: { ...rt, changePct: 1.5 }, SPY: { ...rt, changePct: -0.25 } })!;
    const r = select(f, null);
    assert.deepEqual(r.reasons, []);
    assert.match(r.lines!.ko, /XLK\(\+1.5%\)보다 약했고 SPY\(-0.25%\)보다 강했습니다/);
    assert.match(r.lines!.en, /underperforming XLK .*outperforming SPY/);
    assert.match(r.lines!.ja, /XLK.*を下回り、SPY.*を上回りました/);
    assert.doesNotMatch(r.lines!.en, /0.5%|1.25%/); // No calculated percentage-point spreads in FACTS.
    const altered = { ...f, causes: f.causes.map(c => c.kind === 'peer' ? { ...c, change: -9.99 } : c) };
    assert.ok(select(altered, null).reasons.includes('ko:number'));
    const forged = { ...topic, ko: 'SPY보다 1.25% 강세' };
    const articleAndPeers = facts({}, [article], [], null, { SPY: rt })!;
    assert.ok(select(articleAndPeers, 'news:article', forged).reasons.includes('ko:number'));
    const tie = select(facts({ changePct: 0 }, [], [], null, { SPY: { ...rt, changePct: 0 } })!, null);
    assert.match(tie.lines!.en, /matching SPY \(0%\)/);
    for (const row of [{ ...rt, changePct: null }, { ...rt, missingFields: ['price'] }, { ...rt, session: 'closed' }]) {
        assert.doesNotMatch(select(facts({}, [], [], null, { SPY: row })!, null).lines!.ko, /SPY/);
    }
});

test('뉴스·섹터·실적·비교·근거 없음의 ko와 ja 종결은 앱 경어체다', () => {
    const sector = facts({}, [{ ...article, tickers: ['XLK'], category: 'SECTOR' }])!;
    assert.equal(sector.causes[0].kind, 'sector');
    const results = [select(facts()!, 'news:article', topic), select(sector, 'news:article', topic),
        select(facts({}, [])!, null), select(facts({}, [], [], null, { XLK: rt })!, null)];
    for (const field of ['epsActual=2', 'revenueActual=100']) {
        const f = facts({}, [], [{ ticker: 'NVDA', date: day, text: '[earnings calendar; 2026-12-01; 10:00 ET] NVDA (released; ' + field + ')' }])!;
        results.push(select(f, f.causes[0].id));
    }
    for (const r of results) {
        assert.deepEqual(r.reasons, []);
        assert.match(r.lines!.ko, /습니다\.$/);
        assert.match(r.lines!.ja, /(?:ました|でした|ません)。$/);
    }
});

test('근거에 없는 숫자·옵션 주어·권유·단정 예측·추가 문장 차단', () => {
    const f = facts()!;
    assert.ok(select(f, 'news:article', { ...topic, ko: topic.ko + ' 85%' }).reasons.includes('ko:number'));
    for (const words of [{ ko: '지금 매수하세요', en: 'Buy this stock', ja: '今すぐ買うべき' },
        { ko: '음감마 확대', en: 'Gamma Flip', ja: '負ガンマ' }, { ko: '오를 것이다', en: 'shares will rise', ja: '必ず上昇' }]) {
        const bad = facts({}, [{ ...article, summaryKR: words.ko, summaryJP: words.ja, summaryEN: words.en }])!;
        for (const loc of ['ko','en','ja'] as const) assert.ok(select(bad, 'news:article', words).reasons.some(r => r.startsWith(loc + ':')));
    }
    assert.equal(checkWhy('{"id":null,"topic":null,"why":"Buy now"}', f).ok, false);
});

test('다음 자료 1개. 예정·발표 경계와 ET, 만료·옛 옵션 정의·낡은 지표 배제', () => {
    const earnings = { ticker: 'NVDA', date: '2026-12-02',
        text: '[earnings calendar; 2026-12-02; 08:10 ET] NVDA (estimated schedule; scheduled; not a released result)' };
    const im = { impliedMovePct: 4.5, impliedMoveExpiry: '2026-12-04', impliedMoveDef: 'atm-straddle-mid/1', impliedMoveBasis: 'eod', impliedMoveSession: '2026-11-30' };
    const econ = { generatedAt: new Date(at).toISOString(), events: [
        { country: 'US', impact: 'HIGH', event: 'CPI', date: day, time: '16:00' }] };
    assert.match(facts(im, [], [earnings], econ)!.next!.id, /^earnings:/);
    assert.equal(facts(im, [], [earnings])!.causes.length, 0);
    const actual = { ticker: 'NVDA', date: day, text: '[earnings calendar; 2026-12-01; 10:00 ET] NVDA (released; epsActual=2)' };
    const released = facts({}, [], [actual])!;
    assert.equal(released.causes[0].kind, 'earnings');
    assert.match(select(released, released.causes[0].id).lines!.en, /EPS of 2/);
    assert.equal(facts({}, [], [actual])!.next, null);
    assert.match(facts(im, [])!.next!.text.ko, /±4.5%.*옵션 가격 기준.*11\/30 종가/);
    assert.equal(facts({ ...im, impliedMoveExpiry: '2026-11-30' }, [])!.next, null);
    assert.match(facts({ ...im, impliedMoveDef: null }, [], [], econ)!.next!.text.en, /11:00 ET.*CPI/);
    assert.equal(facts({}, [], [], { ...econ, generatedAt: '2026-11-30T00:00:00Z' })!.next, null);
});

test('실제 사다리에서 Haiku 품질 탈락만 Sonnet 1회, 다음 terra, AWS 호출 0', async () => {
    for (const route of ['haiku', 'sonnet', 'terra', 'nokey']) {
        _resetLadderStateForTest();
        const order: string[] = [];
        const usage = { input: 100, output: 20, cacheWrite: 0, cacheRead: 0 };
        const out = await withFreshTier(() => runLadder({
            purpose: 'WatchlistLine', watchlistWhy: true, system: 'test', userPrompt: '{}', maxTokens: 300, expectJson: true,
            validate: s => JSON.parse(s).ok === true,
        }, async () => { throw Error('legacy'); }, {
            store: memoryStore(), now: () => at, allowlist: () => LADDER_PURPOSES,
            anthropicKey: () => route === 'nokey' ? undefined : 'fixture', openaiKey: () => 'fixture', hasAws: () => true,
            callBedrock55: async () => { assert.fail('AWS'); },
            callAnthropic: async ({ body }) => {
                const model = String(body.model); order.push(model);
                return { modelUsed: model, parsed: { text: JSON.stringify({ ok: route === 'haiku' || (route === 'sonnet' && model === A55S_MODEL) }),
                    stopReason: 'end_turn', refusalCategory: null, hadThinking: false, usage } };
            },
            callOpenAI: async c => { order.push(c.model); return { text: '{"ok":true}', stop: 'end', usage, reasoningTokens: 0 }; },
        }), { sonnet: true });
        assert.equal(JSON.parse(out.text).ok, true);
        assert.deepEqual(order, route === 'haiku' ? [A55_MODEL] : route === 'sonnet' ? [A55_MODEL, A55S_MODEL] :
            route === 'terra' ? [A55_MODEL,A55S_MODEL,'gpt-6.1-terra'] : ['gpt-6.1-terra']);
    }
});

function stub(id: string, exports: unknown) {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports } as any;
}

const cache = new Map<string, any>();
const writes: string[] = [];
stub('../src/services/redisClient', {
    mgetFromCache: async (ks: string[]) => ks.map(k => cache.get(k) ?? null),
    getFromCache: async (k: string) => cache.get(k) ?? null,
    setInCache: async (k: string, v: unknown) => { writes.push(k); cache.set(k,v); return true; },
});
stub('../src/services/watchlistBatchService', { processWatchlistBatch: async (ts: string[]) => ({
    results: ts.filter(t => t === 'NVDA' || t === 'AAPL').map(ticker => ({ ticker, realtime: rt })),
}) });
stub('../src/services/bedrockClient', { callBedrock: () => assert.fail('unexpected legacy generation') });
stub('../src/services/universePolicy', { getSectorForTicker: () => 'XLK' });
const after: Function[] = [];
const ns = require('next/server');
stub('next/server', { ...ns, after: (fn: Function) => after.push(fn) });
let admin = false;
stub('../src/lib/ai/adminAuth', { adminAuthorized: () => admin });
const route = require('../src/app/api/watchlist/ai-line/route');
const shadowRoute = require('../src/app/api/admin/watchlist-ai/shadow/route');
const { whyKey, WHY_SWITCH } = require('../src/services/watchlistWhyShadow');
const { generateLines, lineKey } = require('../src/services/watchlistAiLineService');

test('실제 생성·공개 GET·관리자 GET. 스위치 off/on/만료/오류와 기존 저장본 격리', async () => {
    const clock = Date.now;
    Date.now = () => at;
    try {
        const ts = ['NVDA','AAPL'];
        for (const t of ts) cache.set(lineKey(t), { v: 1, revision: 3, t, at, chain: day, lv: {}, sides: {}, text: { ko:'기존 한 줄', en:'Existing line', ja:'従来の文章' } });
        const old = JSON.stringify(ts.map(t => cache.get(lineKey(t))));
        await generateLines([], { whyTickers: ts });
        for (const t of ts) for (const loc of ['ko','en','ja']) assert.equal(cache.get(whyKey(loc,t,day)).status,'rule');
        assert.equal(writes.filter(k => k.startsWith('wl-ai:shadow:g3:')).length, 6);
        assert.ok(!writes.some(k => ts.includes(k.split(':').pop()!) && k.startsWith('wlai:v2:g3:')));
        assert.equal(JSON.stringify(ts.map(t => cache.get(lineKey(t)))), old);
        const get = async () => (await route.GET(new Request('http://local/?t=NVDA,AAPL&loc=ko'))).json();
        for (const flag of [undefined, 0, 'true', 2]) {
            cache.set(WHY_SWITCH,flag);
            const r = await get();
            assert.equal(r.why, undefined); assert.equal(r.lines.NVDA.text,'기존 한 줄');
        }
        cache.set(WHY_SWITCH,'1');
        const on = await get();
        assert.match(on.why.NVDA.why,/뚜렷한 단일 원인/);
        assert.deepEqual(Object.keys(on.why.NVDA).sort(), ['change','next','session','until','why']);
        const req = new Request('http://local/?t=NVDA&loc=ko&date=' + day);
        assert.equal((await shadowRoute.GET(req)).status,401);
        admin = true;
        assert.equal((await (await shadowRoute.GET(req)).json()).facts.ticker,'NVDA');
        assert.equal((await shadowRoute.GET(new Request('http://local/?t=NVDA&date=2026-02-31'))).status,400);
        assert.equal((await shadowRoute.GET(new Request('http://local/?t=NONE'))).status,404);
        Date.now = () => at + 16*60_000;
        const expired = await get();
        assert.equal(expired.why.NVDA,undefined); assert.equal(expired.lines.NVDA.text,'기존 한 줄');
        cache.set('wlai:off',1);
        assert.deepEqual(await get(),{lines:{},pending:[],off:true});
    } finally { Date.now = clock; admin = false; cache.clear(); }
});


test('근거 선택 모델부터 언어별 저장까지 검증하고, 품질 탈락·하루 상한에서 기존 키를 보전', async () => {
    const ladder = require('../src/lib/ai/llmLadder');
    const original = ladder.runLadder, clock = Date.now;
    const originalCap = process.env.WL_AI_LINE_DAILY_CAP;
    const write = async () => {
        cache.delete('wl-ai:lock:NVDA');
        for (const loc of ['ko','en','ja']) cache.delete(whyKey(loc, 'NVDA', day));
        await generateLines([], { whyTickers: ['NVDA'], publicOnly: true });
        return cache.get(whyKey('ko','NVDA',day));
    };
    try {
        Date.now = () => at;
        process.env.WL_AI_LINE_DAILY_CAP = '2';
        cache.set('ticker-news:v10:NVDA', tickerCache);
        cache.set(lineKey('NVDA'), { marker: 'legacy' });
        let calls = 0;
        let words = topic;
        ladder.runLadder = async (request: any) => {
            calls++;
            assert.equal(request.watchlistWhy, true);
            const prompt = JSON.parse(request.userPrompt);
            assert.equal(prompt.ticker, 'NVDA');
            const id = prompt.causes.find((c: any) => c.kind === 'news')?.id;
            assert.match(id, /^ticker-news:/);
            const text = JSON.stringify({ id, topic: words });
            const gate = request.validate(text);
            if (!gate.ok) throw Error('guard');
            return { text, provider: 'a55' };
        };
        assert.equal(await write(), undefined);
        assert.equal(calls, 0, 'disabled Why has no automatic reader');
        cache.set(WHY_SWITCH, '1');
        const good = await write();
        assert.equal(good.status, 'ai');
        assert.match(good.evidenceId, /^ticker-news:/);
        for (const loc of ['ko','en','ja'] as const) assert.ok(cache.get(whyKey(loc,'NVDA',day)).line.why.includes(topic[loc]));
        words = { ...topic, ko: '새로운 계약 85%' };
        const bad = await write();
        assert.equal(bad.status, 'guard'); assert.equal(bad.line, undefined);
        assert.ok(bad.reasons.includes('ko:number'));
        assert.equal((await write()).status,'skipped');
        assert.equal(calls, 2);
        assert.deepEqual(cache.get(lineKey('NVDA')), { marker: 'legacy' });
    } finally {
        ladder.runLadder = original; Date.now = clock; cache.clear();
        if (originalCap === undefined) delete process.env.WL_AI_LINE_DAILY_CAP;
        else process.env.WL_AI_LINE_DAILY_CAP = originalCap;
    }
});

test('관심종목 전체 HTML. off 기준본과 동일, 무료 첫 표시 행·PRO·다음 자료 누락·만료', () => {
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const clock = Date.now;
    const sync = React.useSyncExternalStore;
    Date.now = () => at;
    React.useSyncExternalStore = (_sub: unknown, snapshot: Function) => snapshot();
    require.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_o,k) => k === '__esModule' ? false : String(k) }); };
    let pro = false, reverse = false, alerts = false, loc = 'ko', on = false, next = true, expired = false;
    const tickers = ['NVDA','AAPL'];
    const data = { rows: { NVDA: rt, AAPL: { ...rt, changePct: 2 } }, earnings: {}, whales: {}, darkPool: {},
        levelsReadyFor: () => true, extrasReadyFor: () => true, isRowStale: () => false, session: 'reg' };
    stub('next-intl', { useLocale: () => loc });
    stub('next/navigation', { useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) });
    stub('next/dynamic', () => () => null);
    stub('@/components/app/AppTickerLogo', { AppTickerLogo: () => null });
    stub('@/components/ui/PriceDisplay', { FlashPrice: ({children}: any) => children });
    stub('@/components/app/InviteShareButton', { InviteShareButton: () => null });
    stub('@/components/app/watchlist/useLongPress', { useStarLongPress: () => () => ({}), lpRowClass: 'lp' });
    stub('@/lib/app/watchlistFlags', { useWatchlistAlertsEnabled: () => alerts, WATCHLIST_CHIP_TIERING: false });
    stub('@/lib/app/watchlist', { useAppWatchlist: () => ({ tickers, count: 2, isPro: pro, unlocked: pro || reverse, proReady: true }), FREE_LIMIT: 5, MAX_ITEMS: 100 });
    stub('@/components/app/watchlist/useWatchlistData', { useWatchlistData: () => data, useWlNow: () => at, wlTickerName: () => '' });
    stub('@/components/app/watchlist/useWatchlistAiLines', { useWatchlistAiLines: () => ({
        get: () => ({ text: 'Max Pain {MP}', insight: 'Legacy insight', chain: day,
            lv: { mp:100, cw:105, pf:95, gf:null }, sides: { mp:'a', cw:'b', pf:'a' }, at }),
        getWhy: (t: string) => on ? { why: 'WHY-' + t, next: next ? 'NEXT-' + t : null, session:'reg', change: 1, until: at + (expired ? -1 : 10000) } : undefined,
    }) });
    try {
        const Page = require('../src/app/[locale]/app-view/watchlist/page').default;
        const render = () => renderToStaticMarkup(React.createElement(Page));
        // Hashes from origin/main bc290d5e1 using the identical fixture, style names and stubs.
        // 12/4: 해석 줄 span 에 세 줄 클래스(aiTx3) 하나 추가 — 그 밖의 마크업은 같다(옛 해시 7b4d78…·683338…·910961…)
        const baseline = ['134fa31bbbdb6cb9ebbabd5c4f31222a931d0e4b4bac2a99571dc546191aef78', '7bbad5083da18e3103f9d2109a7deb08d3e1ba13a64af25affd6d5ce37c73556', 'a40f9ef25418128b60e88afc574cc4317c2d3250350c8976b22913e689d10886'];
        for (const [i, l] of ['ko','en','ja'].entries()) {
            loc = l;
            const html = render();
            assert.ok(html.includes('Legacy insight'));
            // 12/28 목록 끝의 계산기 단추만 분리하고 기존 전체 HTML 해시는 그대로 검사한다.
            const label = ['평단가 계산기', 'Average price calculator', '平均取得単価の計算'][i];
            const entry = `<div class="entry"><button type="button" class="pkSrch" aria-haspopup="dialog">${label}</button></div>`;
            assert.ok(html.endsWith(entry + '</div></div>'));
            assert.equal(createHash('sha256').update(html.replace(entry, '')).digest('hex'),baseline[i]);
        }
        on = true;
        const free = render();
        assert.ok(free.includes('WHY-AAPL') && free.includes('WHY-NVDA') && free.includes('NEXT-AAPL'));
        assert.ok(!free.includes('NEXT-NVDA') && free.includes('chipPro'));
        alerts = true;
        const withBell = render();
        reverse = true;
        const unlocked = render();
        assert.ok(unlocked.includes('NEXT-AAPL') && unlocked.includes('NEXT-NVDA'));
        assert.ok(withBell.includes('pxBellLk') && unlocked.includes('pxBellLk'));
        const title = (html: string) => html.match(/<h1>.*?<\/h1>.*?<\/div>/)?.[0];
        assert.ok(title(withBell)?.includes('2/5'));
        assert.equal(title(unlocked), title(withBell));
        reverse = alerts = false;
        pro = true;
        const full = render();
        assert.ok(title(full)?.includes('>PRO<'));
        assert.ok(full.includes('NEXT-AAPL') && full.includes('NEXT-NVDA'));
        next = false;
        assert.ok(!render().includes('NEXT-'));
        expired = true;
        assert.ok(render().includes('Legacy insight') && !render().includes('WHY-'));
    } finally { React.useSyncExternalStore = sync; Date.now = clock; }
});
