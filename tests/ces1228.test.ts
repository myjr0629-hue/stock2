import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import data from '../src/data/cesReturns.json';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { CES_2027 as s, CES_COPY, CES_ROWS, cesScore, NVDA } from '../src/lib/seo/ces';
import { JANUARY_COPY, type History } from '../src/lib/seo/januaryEffect';
import { MH_LOCALES } from '../src/lib/seo/marketHours';
import { signed } from '../src/lib/seo/santaRally';

test('개막일과 행사 기간 하락 횟수, 개막 전 종가 기준 엔비디아 등락률', () => {
  assert.deepEqual(CES_ROWS.map(r => r.ticker), ['NVDA', 'AMD', 'INTC', 'QCOM', 'MU', 'TSLA', 'AAPL', 'SPY']);
  assert.deepEqual(CES_ROWS.map(r => r.returns.filter(v => v.open < 0).length), [4, 4, 2, 2, 2, 5, 5, 4]);
  assert.deepEqual(CES_ROWS.map(r => r.down), [3, 4, 2, 2, 2, 5, 3, 2]);
  assert.deepEqual(CES_ROWS.map(r => r.up), [2, 1, 3, 3, 3, 0, 2, 3]);
  assert.deepEqual(NVDA.returns.map(r => r.year), [2022, 2023, 2024, 2025, 2026]);
  // 2023년은 +0.745813…%에서 바로 소수 첫째 자리로 반올림한다.
  assert.deepEqual(NVDA.returns.map(r => signed(r.show, 1)), ['−7.0%', '+0.7%', '+4.7%', '−9.0%', '−1.7%']);
  NVDA.returns.forEach((r, i) => {
    const [base, ...prices] = data.closes.NVDA[i];
    [r.open, r.show, r.after].forEach((v, j) => assert.ok(Math.abs(v - (prices[j] - base) * 100 / base) < 1e-10));
  });
});

const prices = { dates: [s.base, s.open, s.end, s.last, '2027-01-19'], closes: [100, 101, 98, 103, 130] };
test('미국 거래일과 결측 처리, 다른 날짜의 종가나 폐막 후 최종일 다음 값 제외', () => {
  assert.deepEqual([s.base, s.open, s.end, s.last], ['2027-01-05', '2027-01-06', '2027-01-08', '2027-01-15']);
  assert.deepEqual(s.days.map(d => d.slice(-2)), ['06', '07', '08', '11', '12', '13', '14', '15']);
  assert.equal(cesScore(s.base, [prices]).state, 'before');
  const score = cesScore(s.end, [prices, { dates: [s.base, s.open], closes: [50, 51] }, null]);
  assert.deepEqual([score.state, score.date, ...score.rows.map(r => [r.ticker, signed(r.pct, 1)])], ['running', s.end, ['NVDA', '−2.0%']]);
  for (const h of [null, { dates: [s.base, s.end], closes: [100, 103] }, { dates: [s.last], closes: [103] },
    { dates: prices.dates, closes: [100] }, ...[NaN, -1, 0, Infinity].map(x => ({ dates: [s.base, s.last], closes: [100, x] }))]) {
    assert.deepEqual(cesScore('2027-02-05', [h, h, h]), { state: 'done', date: s.last, rows: [] });
  }
});

const base = 'https://local.test', views: string[] = [], cache = new Map<string, number>();
let history: Record<string, History> = {}, reads = 0;
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + '/' + l) });
stub('../src/services/intrinioClient', { getCloseHistory: async (t: string) => { reads++; return history[t] ?? null; } });
stub('next/cache', { unstable_cache: (read: () => Promise<number>, parts: string[]) => async () => {
  const key = parts.join('/');
  if (!cache.has(key)) cache.set(key, await read());
  return cache.get(key);
} });
const page = require('../src/app/[locale]/ces-2027-stocks/page') as typeof import('../src/app/[locale]/ces-2027-stocks/page');
const props = (locale: string, symbol = 'NVDA') => ({ params: Promise.resolve({ locale, symbol }), searchParams: Promise.resolve({}) });
const render = async (l: string) => renderToStaticMarkup(await page.default(props(l)));
const at = (day: string, time = '21:01') => Date.parse(`${day}T${time}:00Z`);

test('세 언어 제목·설명·표·일정·FAQ·앱 안내·내부 링크', async t => {
  t.mock.method(Date, 'now', () => at('2026-12-28'));
  for (const l of MH_LOCALES) {
    const c = CES_COPY[l], html = await render(l), meta = await page.generateMetadata(props(l));
    assert.match(c.title, { en: /CES 2027 stocks.*Nvidia/, ko: /CES 2027 관련주.*엔비디아/, ja: /CES 2027関連株.*エヌビディア/ }[l]);
    assert.equal(meta.title, c.title);
    assert.ok(c.title.length <= (l === 'en' ? 60 : 35) && meta.description && meta.description.length <= (l === 'en' ? 155 : 80));
    assert.equal(meta.alternates?.canonical, base + '/' + l + '/ces-2027-stocks');
    for (const lang of MH_LOCALES) assert.equal(meta.alternates?.languages?.[lang], base + '/' + lang + '/ces-2027-stocks');
    assert.equal(meta.alternates?.languages?.['x-default'], base + '/en/ces-2027-stocks');
    assert.ok(html.includes(`<h1>${c.h1}</h1>`) && html.includes(`<strong>${c.answer}</strong><p>${c.peers}</p>`));
    assert.match(html, /data-state="before"/);
    assert.ok(html.includes(c.before) && !html.includes('ces-live'));
    assert.doesNotMatch(html, /undefined|NaN|Infinity|젠슨|Jensen|매수|전망/);
    const tables = [...html.matchAll(/<div class="ces-scroll"><table>.*?<tbody>(.*?)<\/tbody>/g)];
    assert.deepEqual(tables.map(m => m[1].match(/<tr>/g)?.length), [8, 5]);
    assert.deepEqual(tables.map(m => m[1].match(/%<\/td>/g)?.length), [40, 15]);
    assert.match(html, /\.ces-scroll\{max-width:100%;overflow-x:auto\}/);
    assert.match(tables[0][1], /NVDA<small>▲2 ▼3<\/small>.*−7\.0%.*\+0\.7%.*\+4\.7%.*−9\.0%.*−1\.7%/);
    assert.ok(html.includes(c.sessions) && html.includes(c.keynotes));
    assert.match(c.keynotes, l === 'en' ? /Jan 5 at 9:30 PM ET/ : /21:30.*6日?.*11:30/);
    const [faq, breadcrumb] = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'];
    const visible = [...html.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => m.slice(1));
    assert.equal(visible.length, 4);
    assert.deepEqual(visible, c.faq);
    assert.equal(faq['@type'], 'FAQPage');
    assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })));
    assert.equal(breadcrumb.itemListElement[1].item, meta.alternates?.canonical);
    assert.ok(html.includes('/app?from=seo_ces&amp;l=' + l) && html.includes(JANUARY_COPY[l].disc));
    for (const path of ['why/NVDA', 'why/AMD', 'why/TSLA', 'january-effect', 'earnings/NVDA']) assert.ok(html.includes(`href="/${l}/${path}"`));
    assert.ok(views.includes('ces/' + l));
  }
  assert.equal(reads, 0);
});

test('장 마감 전후, 일봉 결측 재시도와 최종 종가 보존', async t => {
  let now = at(s.open, '20:59');
  t.mock.method(Date, 'now', () => now);
  const live = (html: string) => html.split('<table class="ces-live">')[1]?.split('</table>')[0].replace(/<[^>]+>/g, ' ')?.trim();
  cache.clear();
  history = {};
  assert.match(await render('en'), /data-state="before"/);
  now = at(s.open);
  assert.equal(live(await render('en')), undefined);
  history = { NVDA: prices, SPY: { dates: [s.base, s.open], closes: [200, 199] } };
  const first = await render('ko');
  assert.match(first, /data-state="running"/);
  assert.match(live(first)!, /NVDA +\+1\.0% +SPY +−0\.5%$/);
  history.AMD = prices;
  now = at(s.last, '20:59');
  assert.match(live(await render('en'))!, /NVDA +−2\.0% +AMD +−2\.0%$/);
  now = at(s.last);
  history = { NVDA: { dates: [s.last], closes: [103] }, AMD: prices, SPY: { dates: [s.last], closes: [202] } };
  const final = await render('ja');
  assert.match(final, /data-state="done"/);
  assert.match(live(final)!, /NVDA +\+3\.0% +AMD +\+3\.0% +SPY +\+1\.0%$/);
  history = {};
  now = at('2027-03-01');
  assert.equal(live(await render('en')), live(final));
  cache.clear();
});

test('앱 안에서는 설치 안내만 제외', async t => {
  t.mock.method(Date, 'now', () => at('2026-12-28'));
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const l of MH_LOCALES) {
    const html = await render(l);
    assert.doesNotMatch(html, /seo_ces|class="mv-app"/);
    assert.ok(html.includes(CES_COPY[l].answer) && html.includes(`/${l}/why/NVDA`));
  }
});

test('사이트맵 3개·레이아웃·집계·llms·공유 글꼴·관련 화면 진입 링크', async t => {
  t.mock.method(Date, 'now', () => at('2026-12-28'));
  stub('../src/services/redisClient', {});
  stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
  stub('../src/services/whyMarketService', { readWhyMarket: async () => null });
  const { emptySnapshot, isEarningsPageTicker } = require('../src/lib/seo/earningsPage');
  assert.ok(isEarningsPageTicker('NVDA'));
  stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => emptySnapshot(Date.now()) });
  stub('../src/services/whyPageService', {
    isWhyTicker: require('../src/services/whyPageService').isWhyTicker,
    readWhyHub: async () => [], whySitemapEntries: async () => [],
    readWhyPage: async (ticker: string) => ({ ticker, now: Date.now(), day: '2026-12-28', current: null, history: [], quote: null, modified: null }),
  });
  const { buildSitemap } = require('../src/lib/seo/sitemap') as typeof import('../src/lib/seo/sitemap');
  const entries = (await buildSitemap()).filter(e => e.url.endsWith('/ces-2027-stocks'));
  assert.deepEqual(entries.map(e => e.url), MH_LOCALES.map(l => `${base}/${l}/ces-2027-stocks`));
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  assert.ok(PV_GROUPS.includes('ces') && isFoundingBarExcludedPath('/ces-2027-stocks/'));
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/ces-2027-stocks/**': ['./src/assets/why/*.woff']"));
  for (const l of MH_LOCALES) {
    const path = `/${l}/ces-2027-stocks`;
    assert.ok(seo.test(path) && guide.includes(base + path) && isFoundingBarExcludedPath(path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    const count = async (route: string, ticker?: string) => {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l, ticker)));
      return html.split(`href="${path}"`).length - 1;
    };
    for (const route of ['january-effect', 'why', 'market-hours', 'santa-rally', 'dogs-of-the-dow-2027', 'sp500-forecast-2027']) {
      assert.equal(await count(route), 1, route);
    }
    for (const ticker of ['NVDA', 'AMD', 'TSLA', 'INTC', 'QCOM', 'MU']) assert.equal(await count('why/[symbol]', ticker), 1);
    for (const ticker of ['AAPL', 'SPY', 'MSFT']) assert.equal(await count('why/[symbol]', ticker), 0);
  }
});
