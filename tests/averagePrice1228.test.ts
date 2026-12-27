import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { createElement } from 'react';
import { AverageResults } from '../src/app/[locale]/tools/average-price/Calculator';
import { renderToStaticMarkup } from 'react-dom/server';
import { averagePrice, readAmount, sharesForTarget } from '../src/lib/seo/averagePrice';
import { AVG_COPY, averagePricePath } from '../src/lib/seo/averagePriceCopy';
import { PRICE_TICKERS } from '../src/lib/seo/priceOnDate';
import { createQuoteLookup } from '../src/app/[locale]/tools/average-price/quote';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

const holding = { shares: 10, average: 100, current: 80 };
const buy = { shares: 10, price: 80 };
const example = { ...holding, purchases: [buy] };
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-10, String(actual));

test('10주씩 100달러와 80달러, 손실과 본전 상승률의 분모가 다르다', () => {
  const r = averagePrice(example)!;
  assert.deepEqual([r.newAverage, r.totalShares, r.totalCost, r.addedCost], [90, 20, 1800, 800]);
  assert.deepEqual([r.change, r.changePct, r.profit, r.profitPct!.toFixed(2), r.recoveryPct], [-10, -10, -200, '-11.11', 12.5]);
  const gain = averagePrice({ ...example, current: 99 })!;
  assert.deepEqual([gain.profit, gain.profitPct, gain.recoveryPct], [180, 10, 0]);
  const empty = averagePrice({ ...example, current: '' })!;
  assert.deepEqual([empty.newAverage, empty.profit, empty.profitPct, empty.recoveryPct], [90, null, null, null]);
});

test('여러 줄의 가중평균, 소수 주식, 추가 매수 수수료', () => {
  const r = averagePrice({ ...holding, purchases: [buy, { price: 60, shares: 5 }] })!;
  assert.deepEqual([r.totalShares, r.totalCost, r.addedCost, r.newAverage], [25, 2100, 1100, 84]);
  const fraction = averagePrice({ shares: '0.0001', average: '100', purchases: [{ price: 80, shares: '.0003' }] })!;
  close(fraction.totalShares, 0.0004);
  close(fraction.newAverage, 85);
  const fee = averagePrice({ ...example, feePct: '0.1' })!;
  close(fee.addedCost, 800.8);
  close(fee.newAverage, 90.04);
  close(fee.profit!, -200.8);
  assert.equal(averagePrice({ ...example, purchases: Array(5).fill(buy) })?.totalShares, 60);
  for (const n of [0, 6]) assert.equal(averagePrice({ ...example, purchases: Array(n).fill(buy) }), null);
});

test('역산은 추가 매수 전 기준, 소수 수량은 그대로 두고 정수 주만 올림', () => {
  assert.deepEqual(sharesForTarget({ ...example, target: 90 }), { fractional: 10, whole: 10 });
  assert.deepEqual(sharesForTarget({ ...holding, target: 92 }), { fractional: 20 / 3, whole: 7 });
  assert.deepEqual(sharesForTarget({ ...holding, target: 90, feePct: 2.5 }), { fractional: 12.5, whole: 13 });
  assert.deepEqual(sharesForTarget({ ...holding, average: 80, current: 100, target: 90 }), { fractional: 10, whole: 10 });
  assert.deepEqual(sharesForTarget({ ...holding, average: 1.1, current: 0.9, target: 1 }), { fractional: 10, whole: 10 });
  for (const target of [79, 80, 100, 101]) assert.equal(sharesForTarget({ ...holding, target }), 'unreachable');
  for (const feePct of [12.5, 13]) assert.equal(sharesForTarget({ ...holding, target: 90, feePct }), 'unreachable');
  assert.equal(sharesForTarget({ ...holding, current: 100, target: 100 }), 'unreachable');
});

test('필수값 누락, 잘못된 숫자, 범위 초과를 거부한다', () => {
  assert.equal(readAmount('1,300.25'), 1300.25);
  assert.equal(readAmount(1e12), 1e12);
  for (const bad of ['', '  ', 0, '0', -1, '1,2', '0xFF', '1e3', 'x', NaN, Infinity, 1e12 + 1]) {
    assert.equal(readAmount(bad), null);
    for (const field of ['shares', 'average']) assert.equal(averagePrice({ ...example, [field]: bad }), null);
    for (const field of ['price', 'shares']) assert.equal(averagePrice({ ...example, purchases: [buy, { ...buy, [field]: bad }] }), null);
    if (String(bad).trim()) assert.equal(averagePrice({ ...example, current: bad }), null);
    if (Number(bad) !== 0 || !String(bad).trim()) assert.equal(averagePrice({ ...example, feePct: bad }), null);
    assert.equal(sharesForTarget({ ...holding, target: bad }), null);
    assert.equal(sharesForTarget({ ...holding, current: bad, target: 90 }), null);
  }
});

test('환율은 표시용이며 잘못된 환율도 달러 계산을 바꾸지 않는다', () => {
  const render = (locale: 'ko' | 'ja', rate: string, result = averagePrice(example)) =>
    renderToStaticMarkup(createElement(AverageResults, { locale, rate, result }));
  assert.match(render('ko', '1,300'), /117,000원/);
  assert.match(render('ja', '150'), /13,500円/);
  assert.match(render('ko', '1300'), /−260,000원/);
  assert.doesNotMatch(render('ko', ''), /≈|avg-error/);
  for (const invalid of ['0', '-1', 'abc', '1000000000001']) {
    const html = render('ko', invalid);
    assert.ok(html.includes(AVG_COPY.ko.invalid) && html.includes('$90.00'));
    assert.doesNotMatch(html, /≈|NaN|Infinity|undefined/);
  }
  assert.ok(render('ja', '', null).includes(AVG_COPY.ja.invalid));
  const same = averagePrice({ shares: 0.1, average: 0.1, current: 0.1, purchases: [{ price: 0.1, shares: 0.1 }] });
  assert.doesNotMatch(render('ko', '', same), /[+−](?:0%|\$0.00)/);
});

test('시세는 한 번만 조회하고 직접 입력·종목 변경 뒤의 늦은 응답과 오류는 무시한다', async t => {
  const lookup = createQuoteLookup(), urls: string[] = [], prices: number[] = [];
  const apply = (price: number) => prices.push(price);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    const symbol = url.split('=')[1];
    if (symbol === 'FAIL') throw new Error('offline');
    if (symbol === 'EMPTY') return new Response(null, { status: 503 });
    return Response.json({ data: { [symbol]: { price: symbol === 'BAD' ? 0 : 123.45 } }, timestamp: 1700000000000 });
  });
  const first = lookup.load('AAPL', apply);
  await lookup.load('AAPL', apply);
  await first;
  assert.deepEqual(urls, ['/api/live/quotes?symbols=AAPL']);
  const stale = lookup.load('NVDA', apply);
  const edited = lookup.load('TSLA', apply);
  lookup.clear();
  await Promise.all([stale, edited]);
  for (const s of ['FAIL', 'EMPTY', 'BAD']) await lookup.load(s, apply);
  assert.deepEqual(prices, [123.45]);
  assert.equal(urls.length, 6);
});

const base = 'https://local.test', locales = ['en', 'ko', 'ja'] as const;
const props = (locale: string) => ({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) });
const views: string[] = [];
function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + ':' + l) });
stub('../src/lib/seo/priceOnDateData', { readPriceOnDate: async () => assert.fail() });
stub('../src/services/watchlistMovePublic', { moveDay: () => '2026-12-28' });
stub('../src/services/whyPageService', { readWhyHub: async () => [] });
const page = require('../src/app/[locale]/tools/average-price/page') as typeof import('../src/app/[locale]/tools/average-price/page');

test('세 언어 서버 HTML, 제목·문답, 앱 안내 한 번, 시세 목록, 메타데이터', async () => {
  const { PV_GROUPS } = require('../src/lib/marketing/pageViewHuman');
  assert.ok(PV_GROUPS.includes('tools'));
  for (const l of locales) {
    const c = AVG_COPY[l], url = base + averagePricePath(l);
    const meta = await page.generateMetadata(props(l));
    assert.equal(meta.title, c.title);
    assert.equal(meta.alternates?.canonical, url);
    for (const x of locales) assert.equal(meta.alternates?.languages?.[x], base + averagePricePath(x));
    assert.equal(meta.alternates?.languages?.['x-default'], base + averagePricePath('en'));
    const html = renderToStaticMarkup(await page.default(props(l)));
    assert.doesNotMatch(html, /undefined|NaN|Infinity|<form/);
    assert.equal(html.split('<h3>').length - 1, 3);
    assert.equal(html.split('<option ').length - 1, PRICE_TICKERS.length);
    assert.equal(html.split('from=seo_avgcalc').length - 1, 1);
    assert.equal((html.match(/inputMode="decimal"/gi) ?? []).length, l === 'en' ? 7 : 8);
    if (l !== 'en') assert.ok(html.includes(c.fx));
    for (const text of [c.title, c.desc, c.privacy, c.risk, ...c.faq.flat(), '$90.00', '−11.11%', '+12.5%',
      'aria-live="polite"', 'list="avg-tickers"', `/app?from=seo_avgcalc&amp;l=${l}`,
      `/${l}/stock-price-on-date`, `/${l}/tools/expected-move`, `/${l}/my-2026`]) assert.ok(html.includes(text), text);
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    assert.deepEqual([ld['@type'], ld.url, ld.inLanguage, ld.isAccessibleForFree], ['WebApplication', url, l, true]);
    assert.ok(views.includes('tools:' + l));
  }
});

test('세 진입 화면, 하단 띠와 레이아웃의 경로 범위, llms.txt, 사이트맵 등록', async () => {
  const layout = fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  for (const path of ['tools/expected-move', 'stock-price-on-date', 'why']) {
    const hub = require(`../src/app/[locale]/${path}/page`);
    for (const l of locales) {
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.ok(html.includes(`href="${averagePricePath(l)}"`), path);
      assert.ok(isFoundingBarExcludedPath(averagePricePath(l)));
      assert.ok(seo.test(averagePricePath(l)));
    }
  }
  assert.ok(isFoundingBarExcludedPath('/tools/average-price/'));
  for (const other of ['/ko/tools/expected-move', '/en/tools/average-price-extra']) {
    assert.ok(!isFoundingBarExcludedPath(other));
    assert.ok(!seo.test(other));
  }
  const guide = await require('../src/app/llms.txt/route').GET();
  assert.ok((await guide.text()).includes(base + averagePricePath('en')));
  const sitemap = fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8');
  assert.ok(sitemap.includes("langAlternates(base, '/tools/average-price')"));
  assert.ok(fs.readFileSync('next.config.mjs', 'utf8').includes('/**/tools/average-price/**'));
});
