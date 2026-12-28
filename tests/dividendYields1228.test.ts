import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import data from '../src/data/dividendYields.json';
import dogs from '../src/data/dowDogs2027.json';
import prices from '../src/data/yearReturns2026.json';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { DIVIDEND_COPY, dividendFacts, dividendYields } from '../src/lib/seo/dividendYields';
import { EP_LOCALES } from '../src/lib/seo/earningsPage';
import { SP500, moveText, usd } from '../src/lib/seo/yearReturns';

const base = 'https://local.test', slug = 'sp500-dividend-stocks', views: string[] = [];
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + '/' + l) });
stub('../src/services/redisClient', {});
stub('../src/services/intrinioClient', {});
const { isWhyTicker } = require('../src/services/whyPageService');
const page = require('../src/app/[locale]/sp500-dividend-stocks/page') as typeof import('../src/app/[locale]/sp500-dividend-stocks/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const render = async (l: string) => renderToStaticMarkup(await page.default(props(l)));
const plain = (s: string) => s.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
const hubs = ['dogs-of-the-dow-2027', 'best-stocks-2026', 'sp500-stocks-2026', 'korean-investors-2026', 'market-hours'];
const h = dividendYields();

test('S&P 500 정기 배당과 변동 지급액, 종가로 40위까지 독립 재계산', () => {
  assert.equal(new Set(data.rows.map(d => d.t)).size, data.rows.length);
  const expected = data.rows.flatMap(d => {
    assert.ok(SP500.has(d.t) && d.dps > 0 && [4, 12].includes(d.freq));
    assert.equal(d.kind, d.ttm === null ? 'regular' : 'variable');
    const p = prices.rows[d.t as keyof typeof prices.rows];
    if (!p) return [];
    const annual = d.ttm ?? d.freq * d.dps;
    return [{ t: d.t, annual, pct: (Number(p[1]) / Number(p[0]) - 1) * 100, yield: annual / Number(p[1]) * 100 }];
  }).sort((a, b) => b.yield - a.yield || a.t.localeCompare(b.t));
  assert.ok(expected.length >= 47);
  assert.equal(h.rows.length, 40);
  assert.deepEqual(h.rows.map(({ t, annual, pct, yield: y }) => ({ t, annual, pct, yield: y })), expected.slice(0, 40));
  assert.equal(h.down, expected.slice(0, 40).filter(r => r.pct < 0).length);
  assert.equal(h.asOf, prices.asOf);
  assert.deepEqual(h.missing, ['CMCSA']);
  // 분사 전 배당 ÷ 분사 뒤 주가가 되는 IP 는 두 자료 모두에서 뺀다
  assert.ok(!data.rows.some(d => d.t === 'IP') && !('IP' in prices.rows));
  assert.equal(h.rows.find(r => r.t === 'BX')?.annual ?? data.rows.find(r => r.t === 'BX')?.ttm, 5.06);
  assert.equal(data.rows.find(r => r.t === 'PGR')?.ttm, 13.9);
  assert.deepEqual(data.rows.filter(d => d.freq === 12).map(d => d.t).sort(), ['DOC', 'O', 'UDR']);
  if (prices.asOf === '2026-12-24') {
    assert.deepEqual(h.rows.slice(0, 3).map(r => [r.t, r.yield.toFixed(2)]), [['GIS', '7.89'], ['VICI', '7.64'], ['FIS', '7.04']]);
    assert.equal(h.down, 18);
    assert.equal(h.rows[39]!.t, 'WY');
  }
});

test('특별배당을 연환산하지 않고 다우와 겹치는 정기 배당 일치', () => {
  for (const [t, dps] of Object.entries({ COST: 1.47, PCAR: 0.35, WRB: 0.10 })) {
    const r = data.rows.find(d => d.t === t);
    if (r) assert.equal(r.dps, dps);
    assert.ok(!h.rows.some(r => r.t === t));
    assert.ok(dps * 4 / Number(prices.rows[t as keyof typeof prices.rows][1]) < 0.02);
  }
  const overlap = data.rows.filter(d => Object.hasOwn(dogs.members, d.t));
  assert.ok(overlap.some(d => d.t === 'NKE'));
  for (const { t, dps, freq } of overlap) assert.deepEqual({ dps, freq }, dogs.members[t as keyof typeof dogs.members]);
});

test('종가 교체 시 기준일·순위·누락 안내·연말 FAQ도 교체', () => {
  const next = structuredClone(prices) as unknown as NonNullable<Parameters<typeof dividendYields>[0]>;
  next.asOf = '2026-12-31';
  next.rows.CMCSA = [30, 5, '', 0, '', 0];
  delete next.rows.GIS;
  next.rows.BBY![1] = 10;
  const y = dividendYields(next);
  assert.equal(y.asOf, next.asOf);
  assert.equal(y.full, true);
  assert.deepEqual(y.missing, ['GIS']);
  assert.equal(y.rows.length, 40);
  assert.deepEqual(y.rows.slice(0, 2).map(r => r.t), ['BBY', 'CMCSA']);
  for (const l of EP_LOCALES) {
    const facts = dividendFacts(l, y), c = DIVIDEND_COPY[l];
    assert.ok(c.desc(facts).includes(facts.date));
    assert.notEqual(c.faq(facts)[4]![1], c.faq({ ...facts, full: false })[4]![1]);
  }
});

test('세 언어 제목·첫 칸·표·FAQ·구조화 자료·종목 링크·앱 링크', async () => {
  for (const l of EP_LOCALES) {
    const c = DIVIDEND_COPY[l], facts = dividendFacts(l, h);
    assert.deepEqual(Object.keys(c).sort(), Object.keys(DIVIDEND_COPY.en).sort());
    const html = await render(l), m = await page.generateMetadata(props(l));
    assert.equal(m.title, c.title);
    assert.equal(m.alternates?.canonical, base + '/' + l + '/' + slug);
    assert.ok(views.includes('dividend_yields/' + l));
    const top = plain(html.split('<section class="dy-top">')[1]!.split('</section>')[0]!);
    assert.ok(top.includes(c.close(facts.date)) && top.includes(c.down(h.down)));
    for (const r of h.rows.slice(0, 3)) assert.ok(top.includes(r.t + r.yield.toFixed(2) + '%'));
    const rows = [...html.matchAll(/<tr data-t="(\w+)">(.*?)<\/tr>/g)];
    assert.equal(rows.length, 40);
    rows.forEach(([, t, row], i) => {
      const r = h.rows[i]!, cells = [...row!.matchAll(/<td>(.*?)<\/td>/g)].map(m => plain(m[1]!));
      assert.equal(t, r.t);
      assert.equal(cells[0], String(i + 1));
      assert.match(row!, /<small>.+?<\/small>/);
      assert.deepEqual(cells.slice(2), [r.yield.toFixed(2) + '%', usd(r.annual) + (r.kind === 'variable' ? '*' : ''), moveText(r.pct)]);
      assert.equal(row!.includes(`href="/${l}/why/${t}"`), isWhyTicker(t));
    });
    assert.ok(plain(html).includes(c.missing('CMCSA')) && plain(html).includes(c.variable));
    const faq = [...html.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => [plain(m[1]!), plain(m[2]!)]);
    assert.equal(faq.length, 5);
    assert.ok(faq[2]![1]!.includes(facts.monthly));
    const [list, schema] = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]!)['@graph'];
    assert.equal(list.itemListElement.length, 40);
    assert.deepEqual(schema.mainEntity, faq.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })));
    assert.equal(html.split('/app?from=seo_dividend&amp;l=' + l).length, 2);
    for (const route of [...hubs.slice(0, 3), 'my-2026', 'tools/average-price']) assert.ok(html.includes(`href="/${l}/${route}"`));
    assert.match(html, /table-layout:fixed/);
    assert.match(html, /word-break:keep-all/);
    assert.match(html, /\.date\{white-space:nowrap/);
    assert.doesNotMatch(html, /overflow:hidden|text-overflow:ellipsis/);
  }
});

test('앱에서는 설치 칸만 제외', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const l of EP_LOCALES) {
    const html = await render(l);
    assert.doesNotMatch(html, /seo_dividend|class="mv-app"/);
    assert.equal(html.match(/<tr data-t=/g)?.length, 40);
  }
});

test('경로·설치 띠·PV·사이트맵·언어별 링크·OG 글꼴', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T12:00:00Z'));
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]!);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  assert.ok(PV_GROUPS.includes('dividend_yields'));
  for (const l of EP_LOCALES) {
    const path = `/${l}/${slug}`;
    assert.ok(seo.test(path) && isFoundingBarExcludedPath(path) && guide.includes(base + path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    for (const route of hubs) {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.equal(html.split(`href="${path}"`).length - 1, 1, route);
    }
  }
  assert.ok(readFileSync('src/lib/seo/sitemap.ts', 'utf8').includes("langAlternates(base, '/sp500-dividend-stocks')"));
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/sp500-dividend-stocks/**': ['./src/assets/why/*.woff']"));
  assert.ok(readFileSync('src/app/[locale]/sp500-dividend-stocks/opengraph-image.tsx', 'utf8').includes('slice(0, 5)'));
});
