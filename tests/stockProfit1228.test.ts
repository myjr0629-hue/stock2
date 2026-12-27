import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { stockProfit, localWhole } from '../src/lib/seo/stockProfit';
import { PROFIT_COPY, stockProfitPath } from '../src/lib/seo/stockProfitCopy';
import { AVG_COPY } from '../src/lib/seo/averagePriceCopy';
import { PRICE_TICKERS } from '../src/lib/seo/priceOnDate';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import Calculator, { ProfitResults } from '../src/app/[locale]/tools/stock-profit/Calculator';

const trade = { buy: 100, sell: 110, shares: 10 };
const locales = ['ko', 'en', 'ja'] as const;
const close = (n: number, expected: number) => assert.ok(Math.abs(n - expected) < 1e-9, String(n));

test('손계산 세 건 — 이익, 소수 주식 손실, 양쪽 수수료와 배당', () => {
  const cases = [
    [trade, [1000, 1100, 100, 10, 100]],
    [{ buy: '1,200', sell: 900, shares: '.5' }, [600, 450, -150, -25, 1200]],
    [{ ...trade, buyFee: 1, sellFee: 2, dividends: 30 }, [1010, 1108, 98, 9.702970297029703, 100]],
  ] as const;
  for (const [input, expected] of cases) {
    const r = stockProfit(input)!;
    [r.invested, r.received, r.profit, r.returnPct, r.breakEven].forEach((n, i) => close(n, expected[i]));
    assert.equal(stockProfit({ ...input, sell: r.breakEven })!.profit, 0);
  }
  close(stockProfit({ ...trade, buyFee: 1, sellFee: 2 })!.breakEven, 1010 / 9.8);
  assert.equal(stockProfit({ ...trade, dividends: 1200 })!.breakEven, 0);
  assert.deepEqual(stockProfit({ ...trade, buyFee: ' ', sellFee: '', dividends: '0' }), stockProfit(trade));
});

test('양쪽 환율과 수수료·배당을 반영한 원화 손익, 달러 이익이 엔화 손실인 경우', () => {
  const cases = [
    [{ ...trade, buyFx: '1,300', sellFx: '1,350' }, [130000, 55000, 185000, 185000 / 13000]],
    [{ ...trade, buyFee: 1, sellFee: 2, dividends: 30, buyFx: 1300, sellFx: 1250 }, [127400, -55400, 72000, 72000 / 13130]],
    [{ buy: 100, sell: 105, shares: 1, buyFx: 150, sellFx: 140 }, [750, -1050, -300, -2]],
    [{ ...trade, buyFx: 140, sellFx: 140 }, [14000, 0, 14000, 10]],
  ] as const;
  for (const [input, [price, fx, profit, percent]] of cases) {
    const l = stockProfit(input)!.local!;
    assert.equal(l.priceEffect, BigInt(price) * l.unit);
    assert.equal(l.fxEffect, BigInt(fx) * l.unit);
    assert.equal(l.profit, BigInt(profit) * l.unit);
    assert.equal(l.priceEffect + l.fxEffect, l.profit);
    close(l.returnPct, percent);
  }
});

test('소수점과 상한값에서 분해 합계가 계산과 표시 모두 정확히 맞는다', () => {
  for (const shares of ['.00001', '1.25', 123, 1e12]) {
    for (const sellFx of ['1,300.0123', 1270.5, 1e12]) {
      const l = stockProfit({ buy: 50.55, sell: 51.1, shares, buyFee: 0.1, sellFee: 0.12,
        dividends: 1.05, buyFx: 1300.5, sellFx })!.local!;
      assert.equal(l.priceEffect + l.fxEffect, l.profit);
      const shown = localWhole(l);
      assert.equal(shown.priceEffect + shown.fxEffect, shown.profit);
    }
  }
  const tiny = '0.' + '0'.repeat(110) + '1';
  const r = stockProfit({ ...trade, dividends: tiny, buyFx: 150, sellFx: 150 })!;
  close(r.profit, 100);
  close(r.local!.returnPct, 10);
  // 0.4 + 0.4004 = 0.8004, independently rounding both parts would show zero.
  const l = stockProfit({ buy: 1, sell: 1.001, shares: 100, buyFx: 4, sellFx: 4.004 })!.local!;
  assert.deepEqual(localWhole(l), { profit: BigInt(1), priceEffect: BigInt(0), fxEffect: BigInt(1) });
});

test('필수값·선택값·수수료 범위, 잘못된 환율은 달러 결과 보존', () => {
  for (const bad of ['', ' ', '0', 0, -1, '1,2', '1e2', '0xff', 'abc', Infinity, NaN, 1e12 + 1]) {
    for (const key of ['buy', 'sell', 'shares']) assert.equal(stockProfit({ ...trade, [key]: bad }), null);
    if (Number(bad) !== 0) {
      for (const key of ['buyFee', 'sellFee', 'dividends']) assert.equal(stockProfit({ ...trade, [key]: bad }), null);
    }
    for (const key of ['buyFx', 'sellFx']) {
      const r = stockProfit({ ...trade, buyFx: 150, sellFx: 155, [key]: bad })!;
      assert.equal(r.profit, 100);
      assert.equal(r.local, null);
      assert.equal(r.invalidFx, !!String(bad).trim());
    }
  }
  for (const sellFee of [100, 110]) assert.equal(stockProfit({ ...trade, sellFee }), null);
  assert.ok(stockProfit({ ...trade, shares: 1e12, sellFee: 99.99 }));
});

test('환율을 둘 다 넣어야 현지 통화가 표시되고 영어에는 노출되지 않는다', () => {
  const render = (locale: typeof locales[number], buyFx: string, sellFx: string) =>
    renderToStaticMarkup(createElement(ProfitResults, { locale, result: stockProfit({ ...trade, buyFx, sellFx }) }));
  for (const l of ['ko', 'ja'] as const) {
    const c = PROFIT_COPY[l];
    for (const [a, b] of [['', '150'], ['150', ''], ['', ''], ['-1', '150']]) {
      const html = render(l, a, b);
      assert.ok(html.includes('+$100.00') && !html.includes(c.local));
      assert.equal(html.includes(c.invalidFx), a === '-1');
    }
    const html = render(l, '150', '140');
    for (const amount of ['+4,000', '+15,000', '−11,000']) assert.ok(html.includes(amount + c.unit));
    assert.ok(html.includes('+2.67%'));
  }
  assert.doesNotMatch(render('en', '150', '140'), /4,000|2.67%|円|원/);
});

test('종목을 바꾸면 매도가에 시세를 넣고 직접 입력 뒤 도착한 응답은 무시한다', async t => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    return Response.json({ data: { AAPL: { price: 115 }, MSFT: { price: 120 } }, timestamp: 1700000000000 });
  });
  const state: any[] = [], inputs: any[] = [];
  let index = 0;
  t.mock.method(React, 'useState', (initial: any) => {
    const i = index++;
    if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
    return [state[i], (v: any) => { state[i] = typeof v === 'function' ? v(state[i]) : v; }];
  });
  t.mock.method(React, 'useRef', (initial: any) => state[index++] ??= { current: initial });
  const jsx = require('react/jsx-runtime'), original = jsx.jsx;
  t.mock.method(jsx, 'jsx', (type: any, props: any, key: any) => {
    if (type === 'input') inputs.push(props);
    return original(type, props, key);
  });
  function render() {
    index = inputs.length = 0;
    return renderToStaticMarkup(createElement(Calculator, { locale: 'ko', tickers: [['AAPL', 'Apple'], ['MSFT', 'Microsoft']] }));
  }
  const select = (value: string) => inputs[0].onChange({ target: { value }, nativeEvent: { inputType: 'insertReplacementText' } });
  render();
  select('aapl');
  render();
  inputs[0].onBlur();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(render().includes('+$150.00'));
  assert.equal(inputs[1].value, '115');
  inputs[1].onChange({ target: { value: '119' } });
  render();
  select('MSFT');
  render();
  inputs[1].onChange({ target: { value: '99' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(render().includes('−$10.00'));
  assert.equal(inputs[1].value, '99');
  assert.deepEqual(inputs.slice(-2).map(i => i.value), ['', '']);
  assert.deepEqual(urls, ['/api/live/quotes?symbols=AAPL', '/api/live/quotes?symbols=MSFT']);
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
const page = require('../src/app/[locale]/tools/stock-profit/page') as typeof import('../src/app/[locale]/tools/stock-profit/page');

test('세 언어 사전 키, 제목·대체 URL·예시, 설명 3개, 화면 문답과 구조화 자료 일치', async () => {
  const titles = {
    ko: '미국 주식 수익률 계산기 — 환율 손익까지',
    en: 'Stock Profit Calculator — Percentage, Fees and Break-Even Price',
    ja: '米国株の損益計算 — 為替の影響も分けて表示',
  };
  for (const l of locales) {
    const c = PROFIT_COPY[l], url = base + stockProfitPath(l);
    assert.deepEqual(Object.keys(c).sort(), Object.keys(PROFIT_COPY.ko).sort());
    assert.equal(c.title, titles[l]);
    const meta = await page.generateMetadata(props(l));
    assert.equal(meta.title, titles[l]);
    assert.equal(meta.alternates?.canonical, url);
    for (const lang of locales) assert.equal(meta.alternates?.languages?.[lang], base + stockProfitPath(lang));
    assert.equal(meta.alternates?.languages?.['x-default'], base + stockProfitPath('en'));
    const html = renderToStaticMarkup(await page.default(props(l)));
    assert.doesNotMatch(html, /NaN|Infinity|undefined|<form|aria-invalid="true"/);
    assert.equal((html.match(/<option /g) ?? []).length, PRICE_TICKERS.length);
    assert.equal((html.match(/inputMode="decimal"/gi) ?? []).length, l === 'en' ? 6 : 8);
    if (l === 'en') assert.doesNotMatch(html, /exchange rate|currency effect|환율|為替/i);
    else {
      assert.ok(html.includes(c.buyFx) && html.includes(c.sellFx) && html.includes(c.fxHint));
      assert.ok(!html.includes('<h2>' + c.local + '</h2>'));
    }
    assert.equal(c.formulas.length, 3);
    for (const text of [c.title, c.desc, c.disclaimer, AVG_COPY[l].example, AVG_COPY[l].privacy, ...c.formulas,
      '+$100.00', '+10%', '$1,000.00', '$1,100.00', 'aria-live="polite"', `/${l}/tools/average-price`,
      `/${l}/stock-price-on-date`, `/${l}/tools/expected-move`, `/app?from=seo_profitcalc&amp;l=${l}`]) assert.ok(html.includes(text), text);
    assert.equal(html.split('from=seo_profitcalc').length - 1, 1);
    const [app, faq] = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    assert.deepEqual([app['@type'], app.url, app.inLanguage, app.isAccessibleForFree], ['WebApplication', url, l, true]);
    const visible = [...html.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => [m[1], m[2]]);
    assert.equal(visible.length, 3);
    assert.deepEqual(visible, c.faq);
    assert.equal(faq['@type'], 'FAQPage');
    assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({
      '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
    })));
    assert.ok(views.includes('tools:' + l));
  }
});

test('앱 안에서는 설치 안내만 제외하고 계산기와 관련 도구는 유지', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const l of locales) {
    const html = renderToStaticMarkup(await page.default(props(l)));
    assert.doesNotMatch(html, /seo_profitcalc|class="mv-app"/);
    assert.ok(html.includes('+$100.00') && html.includes(`/${l}/tools/average-price`));
  }
});

test('세 진입 화면과 SEO 경로, 하단 띠 제외, tools 집계, 사이트맵, llms.txt와 OG 글꼴 등록', async () => {
  assert.ok(require('../src/lib/marketing/pageViewHuman').PV_GROUPS.includes('tools'));
  const layout = fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  for (const l of locales) {
    const path = stockProfitPath(l);
    assert.ok(guide.includes(base + path));
    assert.ok(seo.test(path) && isFoundingBarExcludedPath(path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    for (const route of ['tools/average-price', 'stock-price-on-date', 'why']) {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.equal(html.split(`href="${path}"`).length - 1, 1);
    }
  }
  assert.ok(isFoundingBarExcludedPath('/tools/stock-profit/'));
  assert.ok(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8').includes("langAlternates(base, '/tools/stock-profit')"));
  assert.ok(fs.readFileSync('next.config.mjs', 'utf8').includes('/**/tools/stock-profit/**'));
});
