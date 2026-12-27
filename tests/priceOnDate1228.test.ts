import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import {
  PRICE_COPY, PRICE_TICKERS, priceDateBounds, priceDatePath, priceRows, priceWindow, validatePriceDate, type DailyBar,
} from '../src/lib/seo/priceOnDate';

const now = Date.parse('2026-12-28T00:00:00+09:00'); // ET 12/27
const d = '2024-06-07', query = { t: 'NVDA', d };
// 공개 차트 GET /api/chart?symbol=NVDA&range=max (2026-12-28 00:38 KST). 조정 종가와 원종가를 구분한다.
const before = { t: Date.parse(d), o: 1197.70, h: 1216.9171, l: 1180.22, c: 1208.88, v: 41238580 };
const after = { t: Date.parse('2024-06-10'), o: 120.37, h: 123.10, l: 117.01, c: 121.79, v: 308134791 };
const rows = (date: string, bars: DailyBar[], at = now) => priceRows('NVDA', priceWindow(date, at), bars);

test('목록과 날짜 검사, 중복 인자와 스크립트 차단', () => {
  assert.deepEqual(validatePriceDate(' nvda ', d, now), query);
  for (const t of ['BRK.B', 'brk-b']) assert.deepEqual(validatePriceDate(t, d, now), { t: 'BRK.B', d });
  for (const t of ['ZZZZZZ', '__proto__', '<script>alert(1)</script>', '', ['NVDA']])
    assert.equal(validatePriceDate(t, d, now), 'badTicker');
  for (const day of ['2024-02-30', '2023-02-29', '2024-2-01', '2024-13-01', '', '<script>', [d]])
    assert.equal(validatePriceDate('NVDA', day, now), 'badDate');
  assert.equal(validatePriceDate('NVDA', '2026-12-28', now), 'tooLate');
  assert.equal(validatePriceDate('NVDA', '2021-12-26', now), 'tooEarly');
  assert.deepEqual(priceDateBounds(now), { min: '2021-12-27', today: '2026-12-27', max: '2026-12-26' });
  assert.equal(priceWindow('2021-12-27', now).from, '2021-12-27');
  for (const day of ['2021-12-27', '2024-02-29']) assert.equal(typeof validatePriceDate('NVDA', day, now), 'object');
});

test('ET의 정규장 마감과 조기 마감 경계', () => {
  for (const [day, hour] of [['2026-06-22', 20], ['2026-11-27', 18], ['2026-12-28', 21]] as const) {
    const close = Date.parse(`${day}T${hour}:00:00Z`);
    assert.equal(validatePriceDate('NVDA', day, close - 1), 'tooLate');
    assert.deepEqual(validatePriceDate('NVDA', day, close), { t: 'NVDA', d: day });
  }
});

test('UTC 자정 일봉, 원종가와 평균, 분할은 시행일 전까지만 반영', () => {
  const first = rows(d, [after, before]);
  assert.deepEqual(first, [{ date: d, quote: {
    open: 1197.70, high: 1216.9171, low: 1180.22, close: 1208.88, average: 1198.56855, volume: 41238580,
    split: { ratios: ['10:1'], price: 120.888 },
  } }]);
  const next = rows('2024-06-10', [after, before])[0].quote;
  assert.equal(next?.close, 121.79);
  assert.equal(next?.split, null);
  assert.equal(priceRows('IBM', priceWindow(d, now), [before])[0].quote?.split, null);
});

test('주말·추수감사절·임시 휴장, 마감 전 다음 일봉과 먼 날짜는 쓰지 않는다', () => {
  for (const day of ['2024-06-08', '2024-06-09']) {
    const weekend = rows(day, [after, before]);
    assert.deepEqual(weekend.map(r => r.date), [d, '2024-06-10']);
    assert.deepEqual(weekend.map(r => r.quote?.close), [1208.88, 121.79]);
    assert.deepEqual(rows(day, [before, after], Date.parse('2024-06-10T19:59:00Z')).map(r => r.date), [d]);
  }
  assert.deepEqual(priceWindow('2024-11-28', now).dates, ['2024-11-27', '2024-11-29']);
  assert.deepEqual(priceWindow('2025-01-09', now).dates, ['2025-01-08', '2025-01-10']);
  assert.deepEqual(priceWindow('2026-11-26', now).dates, ['2026-11-25', '2026-11-27']);
  assert.deepEqual(priceWindow('2026-11-26', Date.parse('2026-11-27T17:59Z')).dates, ['2026-11-25']);
  assert.equal(rows('2024-06-08', [{ ...before, t: Date.parse('2024-06-06') }, after])[0].quote, null);
});

test('빈 값, 역전된 가격 범위, 없거나 중복된 거래일은 자료 없음', () => {
  for (const field of ['o', 'h', 'l', 'c', 'v']) for (const value of [0, -1, NaN, Infinity, '', null, undefined])
    assert.equal(rows(d, [{ ...before, [field]: value }])[0].quote, null);
  for (const bars of [[], [after], [before, before], [{ ...before, h: 1 }]])
    assert.deepEqual(rows(d, bars), [{ date: d, quote: null }]);
});

// 서버만 사용하는 의존성은 모두 메모리 대역으로 교체한다.
function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
const views: string[] = [], calls: unknown[][] = [], writes: number[] = [];
const cache = new Map<string, DailyBar[]>(), counters = new Map<string, number>();
let fetchBars: () => Promise<unknown>;
beforeEach(() => {
  cache.clear(); counters.clear(); calls.length = writes.length = views.length = 0;
  fetchBars = async () => ({ status: 'OK', results: [{ ...before, adjustedClose: 120.888 }, after] });
});
stub('next/headers', { headers: async () => new Headers() });
stub('../src/lib/guruLens/proAccess', {
  clientIpFrom: () => '192.0.2.1',
  upstashProAccessStore: async () => ({ incr: async ([key]: string[]) => {
    assert.ok(!key.includes('192.0.2.1'));
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    return [n];
  } }),
});
stub('../src/services/redisClient', {
  getFromCache: async (key: string) => cache.get(key),
  setInCache: async (key: string, value: DailyBar[], ttl: number) => { writes.push(ttl); cache.set(key, value); return true; },
});
stub('../src/services/massiveClient', { fetchMassive: async (...args: unknown[]) => { calls.push(args); return fetchBars(); } });
stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + ':' + l) });
const Module = require('node:module'), load = Module._load;
Module._load = (id: string, ...args: unknown[]) => id === 'server-only' ? {} : load.call(Module, id, ...args);
const { readPriceOnDate } = require('../src/lib/seo/priceOnDateData') as typeof import('../src/lib/seo/priceOnDateData');
Module._load = load;
const page = require('../src/app/[locale]/stock-price-on-date/page') as typeof import('../src/app/[locale]/stock-price-on-date/page');
const props = (locale: string, params = {}) => ({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(params) });
const render = async (l: string, q = {}) => renderToStaticMarkup(await page.default(props(l, q)));

test('±10일, 성공만 30일 보관, 캐시 적중도 IP별 분당 20회 상한에 포함', async () => {
  for (let i = 0; i < 20; i++) assert.equal(typeof await readPriceOnDate(query, now), 'object');
  assert.equal(await readPriceOnDate(query, now), 'limited');
  assert.equal(typeof await readPriceOnDate(query, now + 60000), 'object');
  assert.deepEqual(calls, [['/v2/aggs/ticker/NVDA/range/1/day/2024-05-28/2024-06-17', { adjusted: 'false', sort: 'asc', limit: '21' }, false]]);
  assert.deepEqual(writes, [2592000]);
  assert.equal([...cache.values()][0].length, 1);
});

test('실패·비정상·휴장 직후 한쪽 결과는 저장하지 않는다', async () => {
  await readPriceOnDate({ t: 'NVDA', d: '2024-06-08' }, Date.parse('2024-06-10T19:00Z'));
  assert.match(String(calls[0][0]), /\/2024-06-09$/);
  fetchBars = async () => ({ status: 'OK', results: [{ ...before, c: 0 }] });
  assert.ok((await render('ko', query)).includes(PRICE_COPY.ko.missing));
  fetchBars = async () => ({ status: 'ERROR', results: [] });
  assert.equal(await readPriceOnDate(query, now), 'retry');
  fetchBars = async () => { throw new Error(); };
  assert.ok((await render('ko', query)).includes(PRICE_COPY.ko.retry));
  assert.deepEqual(writes, []);
});

test('시세 요청이 멈춰도 6초 안에 재시도 안내', async () => {
  fetchBars = () => new Promise(() => {});
  const start = performance.now();
  assert.equal(await readPriceOnDate(query, now), 'retry');
  assert.ok(performance.now() - start < 6000);
  assert.deepEqual(writes, []);
});

test('세 언어 서버 HTML, 첫 화면만 색인, 잘못된 입력은 조회하지 않는다', async t => {
  t.mock.method(Date, 'now', () => now);
  for (const l of ['en', 'ko', 'ja'] as const) {
    const path = priceDatePath(l), c = PRICE_COPY[l];
    const initial = await page.generateMetadata(props(l));
    assert.deepEqual(initial.robots, { index: true, follow: true });
    const meta = await page.generateMetadata(props(l, query));
    assert.deepEqual(meta.robots, { index: false, follow: true });
    assert.equal(meta.alternates?.canonical, 'https://local.test' + path);
    assert.deepEqual(initial.alternates, meta.alternates);
    const html = await render(l), bad = await render(l, { t: '<script>', d });
    assert.ok(bad.includes(c.badTicker) && !bad.includes('<script>'));
    assert.ok(html.includes(`action="${path}"`) && html.includes('method="get"') && html.includes('type="date"'));
    assert.equal(html.split('<option ').length - 1, PRICE_TICKERS.length);
    const result = await render(l, { ...query, d: '2024-06-08' });
    assert.equal(result.split('<article ').length, 3);
    assert.equal(result.split('<h3>').length, 4);
    for (const s of [c.raw, c.holiday, c.noSplit, '$1,208.88', '$120.888', '$121.79', '$1,198.56855', '41,238,580', 'https://www.irs.gov/publications/p561', `/${l}/stock-split-history`]) assert.ok(result.includes(s), s);
    assert.equal(result.split('from=seo_price_date').length, 2);
    assert.equal((html + result + bad).match(/undefined|NaN|Infinity/)?.[0], undefined);
    assert.ok(views.includes('price_date:' + l));
  }
  assert.equal(calls.length, 1);
});

test('등록과 진입 링크, 전체 및 한국어 사이트맵', async () => {
  assert.ok(PV_GROUPS.includes('price_date'));
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /isSeoRoute = .*\|stock-price-on-date\|/);
  assert.ok(isFoundingBarExcludedPath('/stock-price-on-date'));
  assert.ok(!isFoundingBarExcludedPath('/en/stock-price-on-date/more'));
  for (const path of ['stock-split-history', 'stock-splits-2027']) {
    const hub = require(`../src/app/[locale]/${path}/page`);
    for (const l of ['ko', 'en', 'ja'] as const) {
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.ok(html.includes(`href="${priceDatePath(l)}"`));
      assert.ok(isFoundingBarExcludedPath(priceDatePath(l)));
    }
  }
  stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
  stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => { throw new Error(); } });
  stub('../src/services/whyPageService', { whySitemapEntries: async () => [] });
  stub('../src/services/whyMarketService', { readWhyMarket: async () => null });
  const { buildSitemap } = require('../src/lib/seo/sitemap') as typeof import('../src/lib/seo/sitemap');
  const urls = (entries: Awaited<ReturnType<typeof buildSitemap>>) => entries.map(e => e.url).filter(u => u.includes('stock-price-on-date'));
  const expected = ['en', 'ko', 'ja'].map(l => `https://local.test/${l}/stock-price-on-date`);
  assert.deepEqual(urls(await buildSitemap()), expected);
  assert.deepEqual(urls(await buildSitemap(['ko'])), [expected[1]]);
  const guide = await require('../src/app/llms.txt/route').GET();
  assert.ok((await guide.text()).includes(expected[0]));
});

test('그날 뒤 분할이 없다는 말은 이력이 있는 종목에만', async () => {
  const { noLaterSplit, splitNote, PRICE_COPY } = await import('../src/lib/seo/priceOnDate');
  assert.equal(noLaterSplit('NVDA', '2024-06-10', '2026-12-28'), true); assert.equal(noLaterSplit('NVDA', '2024-06-07', '2026-12-28'), false);
  assert.equal(noLaterSplit('ZZZZ', '2024-06-10', '2026-12-28'), false); assert.equal(splitNote(null, 'ko', true), PRICE_COPY.ko.noSplit); assert.equal(splitNote(null, 'ko'), PRICE_COPY.ko.unadjusted);
});

test('ETF 도 찾고, 분할 환산값은 소수 넷째 자리까지', async () => {
  const { PRICE_TICKERS, laterSplits, splitNote } = await import('../src/lib/seo/priceOnDate');
  for (const t of ['SPY', 'QQQ', 'VOO', 'SCHD']) assert.ok(PRICE_TICKERS.includes(t), t);
  assert.ok(splitNote(laterSplits('TSLA', '2022-08-24', '2026-12-28', 891.29), 'en').includes('$297.0967 '));
});
