import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { washSale, washWindow } from '../src/lib/seo/washSale';
import { washSalePath, WASH_COPY } from '../src/lib/seo/washSaleCopy';
import { LossResults } from '../src/app/[locale]/tools/wash-sale/Calculator';

const example = {
  saleDate: '2026-12-31', shares: 100, basis: 10, sell: 7.5,
  purchaseDate: '2027-01-15', purchased: 100, price: 8,
};
const locales = ['en', 'ko', 'ja'] as const;

test('IRS Publication 550 Wash Sales Example 1 및 연말 일요일과 다음 거래일', () => {
  assert.deepEqual(washSale(example), {
    window: { start: '2026-12-01', saleDate: '2026-12-31', end: '2027-01-30',
      earliest: '2027-01-31', trading: '2027-02-01', covered: true },
    status: 'inside', matched: 100, totalLoss: 250, disallowed: 250, remaining: 0,
    totalBasis: 1050, adjustedPerShare: 10.5,
  });
});

test('40주 부분 재매수와 140주 초과 재매수 모두 조정 대상에만 주당 손실을 더한다', () => {
  for (const [purchased, expected] of [[40, [40, 100, 150, 420]], [140, [100, 250, 0, 1370]]] as const) {
    const r = washSale({ ...example, purchased })!;
    assert.deepEqual([r.matched, r.disallowed, r.remaining, r.totalBasis], expected);
    assert.equal(r.adjustedPerShare, 10.5);
  }
  const r = washSale({ ...example, shares: '.3', purchased: '.2', basis: 10.3, sell: 10.1, price: 8.1 })!;
  assert.deepEqual([r.totalLoss, r.disallowed, r.remaining, r.totalBasis, r.adjustedPerShare], [0.06, 0.04, 0.02, 1.66, 8.3]);
});

test('−30일, 매도 당일, +30일 포함, 양쪽 31일 제외', () => {
  for (const purchaseDate of ['2026-12-01', '2026-12-31', '2027-01-30']) {
    const r = washSale({ ...example, purchaseDate })!;
    assert.equal(r.status, 'inside');
    assert.equal(r.disallowed, 250);
  }
  for (const purchaseDate of ['2026-11-30', '2027-01-31']) {
    const r = washSale({ ...example, purchaseDate })!;
    assert.deepEqual([r.status, r.disallowed, r.remaining, r.totalBasis, r.adjustedPerShare], ['outside', 0, 250, 800, null]);
  }
});

test('윤년, 미국 서머타임 양방향, 신정과 주말 연속 휴장, 휴장표 범위 밖', () => {
  for (const [sale, start, end, earliest] of [
    ['2024-02-29', '2024-01-30', '2024-03-30', '2024-03-31'],
    ['2026-03-09', '2026-02-07', '2026-04-08', '2026-04-09'],
    ['2026-10-30', '2026-09-30', '2026-11-29', '2026-11-30'],
    ['2026-12-01', '2026-11-01', '2026-12-31', '2027-01-01'],
  ]) {
    const w = washWindow(sale)!;
    assert.deepEqual([w.start, w.end, w.earliest], [start, end, earliest]);
    assert.equal((Date.parse(end) - Date.parse(start)) / 86400000 + 1, 61);
  }
  assert.equal(washWindow('2026-12-01')!.trading, '2027-01-04');
  assert.equal(washWindow('2024-02-29')!.covered, false);
});

test('이익·본전·날짜 생략 시 조정 없음, 재매수일을 지우면 남은 예시 값 무시', () => {
  for (const sell of [10, 11]) {
    const r = washSale({ ...example, sell })!;
    assert.equal(r.status, sell === 10 ? 'even' : 'gain');
    assert.deepEqual([r.totalLoss, r.disallowed, r.remaining, r.matched, r.totalBasis, r.adjustedPerShare], [0, 0, 0, 0, 800, null]);
  }
  const r = washSale({ ...example, purchaseDate: '' })!;
  assert.deepEqual(r, washSale({ saleDate: example.saleDate, shares: 100, basis: 10, sell: 7.5 }));
  assert.deepEqual([r.status, r.disallowed, r.remaining, r.totalBasis, r.adjustedPerShare], ['noPurchase', 0, 250, null, null]);
});

test('실재하지 않는 날짜, 숫자 형식 오류, 음수·0·비유한값과 불완전한 입력 거부', () => {
  for (const invalid of ['2026-02-29', '2026-04-31', '2026-12-32', '2026-13-01', '2026-1-2', ' ', '2026-01-01T00:00Z']) {
    for (const key of ['saleDate', 'purchaseDate']) assert.equal(washSale({ ...example, [key]: invalid }), null);
  }
  assert.equal(washSale({ ...example, saleDate: '' }), null);
  for (const bad of ['', ' ', '1,2', '1e2', '-1', 'a', 0, Infinity, NaN, 1e12 + 1]) {
    for (const key of ['shares', 'basis', 'sell', 'purchased', 'price']) assert.equal(washSale({ ...example, [key]: bad }), null);
  }
});

const base = 'https://local.test', views: string[] = [];
const props = (locale: string) => ({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) });
function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (group: string, l: string) => views.push(group + ':' + l) });
stub('../src/lib/seo/priceOnDateData', { readPriceOnDate: async () => assert.fail() });
stub('../src/services/watchlistMovePublic', { moveDay: () => '2026-12-28' });
stub('../src/services/whyPageService', { readWhyHub: async () => [] });
const page = require('../src/app/[locale]/tools/wash-sale/page') as typeof import('../src/app/[locale]/tools/wash-sale/page');

test('언어별 키, 제목, 대체 주소, 입력 7개, 예시, 달력, 설명 및 FAQ와 구조화 자료 일치', async () => {
  const titles = {
    en: 'Wash Sale Calculator — 30-Day Window and Disallowed Loss',
    ko: '워시 세일 계산기 — 미국 주식 30일 규칙과 공제 못 하는 손실',
    ja: 'ウォッシュセール計算 — 米国株の30日ルールと控除できない損失',
  };
  for (const l of locales) {
    const c = WASH_COPY[l], url = base + washSalePath(l);
    assert.deepEqual(Object.keys(c).sort(), Object.keys(WASH_COPY.en).sort());
    const meta = await page.generateMetadata(props(l));
    assert.equal(meta.title, titles[l]);
    assert.equal(meta.alternates?.canonical, url);
    for (const lang of locales) assert.equal(meta.alternates?.languages?.[lang], base + washSalePath(lang));
    assert.equal(meta.alternates?.languages?.['x-default'], base + washSalePath('en'));
    const html = renderToStaticMarkup(await page.default(props(l)));
    const body = html.replace(/<script.*?<\/script>/gs, '');
    assert.doesNotMatch(body, /NaN|Infinity|undefined|<form|aria-invalid="true"/);
    assert.equal((body.match(/type="date"/g) ?? []).length, 2);
    assert.equal((body.match(/inputmode="decimal"/gi) ?? []).length, 5);
    assert.equal((body.match(/autocomplete="off"/gi) ?? []).length, 7);
    assert.equal((body.match(/href="https:\/\/www.irs.gov\/publications\/p550/g) ?? []).length, 1);
    assert.equal(c.explanations.length, 3);
    for (const text of [c.title, c.desc, c.example, c.hint, c.scope, c.privacy, c.disclaimer, c.closed, c.adjusted,
      ...c.explanations, '$250.00', '$1,050.00', '$10.50', '2026-12-01', '2026-12-31', '2027-01-30', '2027-01-31',
      '2027-02-01', 'aria-live="polite"', 'repeat(3,minmax(0,1fr))', c.app, `/app?from=seo_washsale&amp;l=${l}`]) {
      assert.ok(body.includes(text), text);
    }
    for (const route of ['tools/average-price', 'tools/stock-profit', 'stock-price-on-date', 'market-hours']) {
      assert.ok(body.includes(`href="/${l}/${route}"`));
    }
    const [app, faq] = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    assert.deepEqual([app['@type'], app.url, app.inLanguage, app.isAccessibleForFree], ['WebApplication', url, l, true]);
    const visible = [...body.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => [m[1], m[2]]);
    assert.equal(visible.length, 4);
    assert.deepEqual(visible, c.faq);
    assert.equal(faq['@type'], 'FAQPage');
    assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({
      '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
    })));
    assert.ok(views.includes('tools:' + l));
  }
});

test('기간 밖·이익·선택 날짜 없음·오류 안내 및 앱에서 설치 안내만 제외', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const locale of locales) {
    const c = WASH_COPY[locale];
    for (const [input, expected] of [[{ sell: 12 }, c.gain], [{ purchaseDate: '2027-02-01' }, c.outside],
      [{ purchaseDate: '' }, c.noPurchase], [{ price: '' }, c.invalid]] as const) {
      const html = renderToStaticMarkup(createElement(LossResults, { locale, result: washSale({ ...example, ...input }) }));
      assert.ok(html.includes(expected));
      assert.ok(!html.includes('$10.50'));
    }
    const html = renderToStaticMarkup(await page.default(props(locale)));
    assert.doesNotMatch(html, /seo_washsale|class="mv-app"/);
    assert.ok(html.includes('$1,050.00') && html.includes(`/${locale}/tools/stock-profit`));
  }
});

test('SEO 경로, 하단 띠 제외, tools 집계, llms.txt, OG 글꼴 및 5개 진입 화면', async () => {
  assert.ok(require('../src/lib/marketing/pageViewHuman').PV_GROUPS.includes('tools'));
  const layout = fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  for (const l of locales) {
    const path = washSalePath(l);
    assert.ok(guide.includes(base + path));
    assert.ok(seo.test(path) && isFoundingBarExcludedPath(path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    for (const route of ['tools/stock-profit', 'stock-price-on-date', 'market-hours', 'why', 'my-2026']) {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.equal(html.split(`href="${path}"`).length - 1, route === 'my-2026' && l !== 'en' ? 0 : 1, route);
    }
  }
  assert.ok(isFoundingBarExcludedPath('/tools/wash-sale/'));
  assert.ok(fs.readFileSync('next.config.mjs', 'utf8').includes('/**/tools/wash-sale/**'));
  const source = fs.readFileSync('src/app/[locale]/tools/wash-sale/Calculator.tsx', 'utf8');
  assert.doesNotMatch(source, /fetch\(|localStorage|sessionStorage|URLSearchParams|QuoteFields|sendBeacon/);
});
