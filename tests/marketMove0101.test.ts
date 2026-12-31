// 시장 전체의 «왜» — 제목 거르기, 문장 검사, 만들기, 저장본 사용 조건
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMarket, enoughCoverage, marketFacts, marketTitle, marketWhyFits, MARKET_REVIEW } from '../src/lib/ai/marketMove';

const D = '2026-12-31', at = Date.parse('2026-12-31T19:30:00Z');
const a = (title: string, source: string, host: string, h = '17:00') => ({ title, source, host, publishedAt: `2026-12-31T${h}:00Z`, via: 'rss' as const });
const real = [
  a('Update: US Equity Indexes Fall as Oil Prices Surge on Geopolitical Concerns', 'Yahoo Finance', 'finance.yahoo.com', '17:49'),
  a("Wall Street slides on New Year's Eve as oil and copper climb", 'Seeking Alpha', 'seekingalpha.com', '16:47'),
  a('US Stock Market Today: Wall Street falls for fourth day as oil jumps 6% on Iran tensions', 'CNBC TV18', 'cnbctv18.com', '15:30'),
];
const good = { evidence: [1, 2], en: 'U.S. stocks fell as oil prices surged on geopolitical concerns.', ko: '미국 증시는 지정학적 불안으로 유가가 급등하면서 내렸습니다.', ja: '米国株は地政学的な懸念で原油価格が急騰し、下落しました。' };

test('제목 — 미국 증시가 그 방향으로 움직인 까닭을 말하는 것만', () => {
  for (const t of ['US Stocks Slip As Oil Prices Rise', 'Dow, S&P 500, Nasdaq fall as oil jumps in 2026\'s final trading day', 'Why Is the US Stock Market Falling Today? Dow Drops 600 Points as Oil Prices Surge on Iran Tensions', 'S&P 500 slides on final day of 2026 as oil prices and Treasury yields jump', ...real.map(x => x.title)]) assert.equal(marketTitle(t, -1.2), true, t);
  for (const t of ['Dow Jones Futures Fall As Oil Prices, Yields Jump', 'US Stocks Rise as Oil Falls', 'US Stocks Fall on the Last Trading Day of 2026', 'Canadian Stock Market Today: TSX slips as higher yields weigh', 'Asian stocks fall as oil climbs',
    'S&P 500 falls 5% this month as rates rise', 'Is a Stock Market Crash Coming After the Nasdaq\'s 16% Slide?', 'Nvidia stock falls as AI worries grow', 'Bitcoin Edges Up as S&P 500 Slips', 'Datadog Advances on Wall Street Amid Cloud Sector Gains', 'Oil falls after stocks rise']) assert.equal(marketTitle(t, -1.2), false, t);
  assert.equal(marketTitle('Stocks rally as inflation cools', 1.1), true); assert.equal(marketTitle('Stocks rally as inflation cools', -1.1), false);
});
test('근거 — 개장 뒤 그날 기사만, 매체 둘·검증 매체 하나', () => {
  const f = marketFacts(D, 'reg', -1.2, [...real, a('US stocks fall as oil jumps', 'Old', 'reuters.com', '12:00'), { ...real[0]!, publishedAt: '2026-12-30T17:00:00Z', title: 'Stocks fall as yields rise' }], at);
  assert.equal(f.articles.length, 3); assert.equal(enoughCoverage(f), true);
  assert.equal(enoughCoverage({ ...f, articles: f.articles.slice(0, 1) }), false); assert.equal(enoughCoverage({ ...f, change: -0.6 }), false);
  assert.equal(enoughCoverage(marketFacts(D, 'reg', -1.2, [real[2]!], at)), false);
});
test('문장 — 통과와 거절', () => {
  const f = marketFacts(D, 'reg', -1.2, real, at), ck = (x: object) => { const c = checkMarket(JSON.stringify({ ...good, ...x }), f); return c.ok ? 'ok' : c.reason; };
  assert.equal(ck({}), 'ok'); assert.equal(ck({ evidence: [1] }), 'single-source'); assert.equal(ck({ evidence: [3, 1] }), 'publisher'); assert.equal(ck({ evidence: [1, 9] }), 'evidence');
  assert.equal(ck({ en: 'U.S. stocks rose as oil prices surged on geopolitical concerns.' }), 'form'); assert.equal(ck({ ko: '미국 증시는 유가가 급등하면서 올랐습니다.' }), 'form');
  assert.equal(ck({ en: 'U.S. stocks fell as oil prices surged 6% on geopolitical concerns.' }), 'number'); assert.equal(ck({ en: 'U.S. stocks fell as traders await what the Fed will decide next.' }), 'unrelated');
  assert.equal(ck({ ko: '미국 증시는 유가가 급등했습니다. 그래서 내렸습니다.' }), 'style'); assert.equal(ck({ ja: '米国株は原油が急騰しました。そのため下落しました。' }), 'style');
  const c = checkMarket(JSON.stringify({ evidence: [], en: '', ko: '', ja: '' }), f); assert.equal(c.ok ? '' : c.reason, 'none');
});
test('화면 조건 — 같은 날·같은 방향·근거 둘', () => {
  const doc = { at, date: D, session: 'reg' as const, change: -1.2, status: 'ai' as const, line: good, sources: real.slice(0, 2), count: 3 };
  assert.equal(marketWhyFits(doc, D, at + 1000, 'down'), true); assert.equal(marketWhyFits(doc, D, at + 1000, 'up'), false); assert.equal(marketWhyFits(doc, '2027-01-04', at, 'down'), false);
  assert.equal(marketWhyFits({ ...doc, status: 'none' }, D, at + 1000, 'down'), false); assert.equal(marketWhyFits(null, D, at, 'down'), false);
});

function stub(name: string, exports: unknown) { const id = require.resolve(name); require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule; }
const store = new Map<string, any>();
stub('../src/services/redisClient', { getFromCache: async (k: string) => store.get(k) ?? null, setInCache: async (k: string, v: unknown) => { store.set(k, v); return true; } });
stub('../src/services/watchlistMoveShadow', { callMoveModel: async () => { throw Error('model'); } });
test('만들기 — 검토 통과 저장, 거절 뒤 한 번 고침, 빈 회차가 확인된 문장을 지우지 않음', async () => {
  const { makeMarketWhy } = require('../src/services/marketMoveService');
  const quote = (change: number) => ({ change, session: 'reg', at }), view = (c: number, session = 'reg') => ({ day: D, now: at, session, indices: [{ ticker: 'SPY', quote: quote(c) }, { ticker: 'QQQ', quote: quote(c * 1.2) }], sectors: [], stocks: [], reason: null, modified: null });
  const yes = JSON.stringify({ reason: '근거가 있다', supported: true, same_event: true, direction_ok: true, same_meaning: true, ko_natural: true, ja_natural: true });
  const articles = async () => real; let calls = 0, reviews = 0;
  const model = async (s: string) => { calls++; if (s !== MARKET_REVIEW) return { raw: JSON.stringify(good) }; return { raw: ++reviews === 1 ? yes.replace('"ko_natural":true', '"ko_natural":false') : yes }; };
  const d = await makeMarketWhy(view(-1.2), at, { articles, model }); assert.equal(d.status, 'ai'); assert.equal(calls, 4); assert.equal(d.sources.length, 2);
  assert.equal((await makeMarketWhy(view(-1.2), at + 60_000, { articles, model })).at, at); assert.equal(calls, 4, '90분 안에는 다시 부르지 않는다');
  assert.equal((await makeMarketWhy(view(-1.2, 'closed'), at + 3 * 3600_000, { articles: async () => [], model })).at, at, '기사가 비어도 확인된 문장을 둔다');
  assert.equal((await makeMarketWhy(view(1.2), at + 4 * 3600_000, { articles: async () => [], model })).status, 'none', '방향이 바뀌면 옛 문장을 버린다');
  assert.equal(await makeMarketWhy(view(-0.4), at, { articles, model }), null); assert.equal(await makeMarketWhy(view(-1.2, 'pre'), at, { articles, model }), null);
});

test('장마감 알림 본문 — 마감 뒤 이유와 공식 종가의 방향이 같을 때만', async () => {
  const { marketPushLines } = require('../src/lib/ai/marketMove');
  const doc = { at, date: D, session: 'closed' as const, change: -1.07, status: 'ai' as const, line: good, sources: real.slice(0, 2), count: 3 };
  const en = 'At the 2026-12-31 regular-session cash close, the S&P 500 fell -0.84% and the NASDAQ Composite fell -0.83%.';
  assert.deepEqual(marketPushLines(doc, D, at + 1, en), { en: 'S&P 500 −0.84%. ' + good.en, ko: 'S&P 500 −0.84%. ' + good.ko, ja: 'S&P 500 −0.84%。' + good.ja });
  assert.match(marketPushLines(doc, D, at + 1, 'The S&P 500 fell 0.84% on the day.')!.ko, /^S&P 500 −0\.84%\. /);
  for (const [d, text] of [[doc, 'The S&P 500 rose +0.12% while the Nasdaq fell -0.3%.'], [doc, 'Stocks ended lower.'], [doc, null], [{ ...doc, session: 'reg' }, en], [{ ...doc, date: '2026-12-30' }, en], [{ ...doc, status: 'none' }, en], [null, en], [{ ...doc, change: 1 }, en]] as const) assert.equal(marketPushLines(d as never, D, at + 1, text), null);
});

test('장마감 리포트 근거 — 방향이 같은 마감 이유만, 기사 둘 이상일 때만 지시가 붙는다', () => {
  const { marketWhyNews } = require('../src/lib/ai/marketMove');
  const C = require('../scripts/lambda-cross-sector/closingReport');
  const doc = { at, date: D, session: 'closed', change: -1.07, status: 'ai', line: good, sources: real.slice(0, 2), count: 3 };
  const items = marketWhyNews(doc, D, at + 1, -0.89);
  assert.equal(items.length, 2); assert.match(items[0].description, /stocks fell/);
  const twice = marketWhyNews({ ...doc, sources: [real[1], real[0], { ...real[0], title: 'Update: Equities Fall Intraday; Oil Jumps' }] }, D, at + 1, -0.89);
  assert.deepEqual(twice.map((x: any) => x.source), ['Seeking Alpha', 'Yahoo Finance'], '같은 매체는 하나만');
  for (const [d, p] of [[doc, 0.2], [doc, null], [{ ...doc, session: 'reg' }, -1], [{ ...doc, status: 'none' }, -1], [null, -1]]) assert.deepEqual(marketWhyNews(d, D, at + 1, p), []);
  const news = C.newsEvidence(items, D, new Date(at), 960).map((n: object, i: number) => ({ ...n, id: 'market-' + (91 + i) }));
  assert.equal(news.length, 2); assert.equal(news[0].source, 'Yahoo Finance');
  const ask = (n: object[]) => C.buildClosingPrompt({ sessionDate: D, macroStr: '', evidence: { news: n }, sectorSummaries: [], keyLevelsSchema: '', keyLevelsRequirement: '' });
  assert.match(ask(news), /market-91 and market-92 each report the reason/); assert.doesNotMatch(ask(news.slice(0, 1)), /each report the reason/); assert.doesNotMatch(ask([]), /each report the reason/);
});
