import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { superficialLoss } from '../src/lib/seo/superficialLoss';
import { SUPERFICIAL_COPY as c } from '../src/lib/seo/superficialLossCopy';
import { WASH_COPY } from '../src/lib/seo/washSaleCopy';
import Calculator, { LossResults } from '../src/app/[locale]/tools/superficial-loss/Calculator';

const example = { saleDate: '2026-12-31', shares: 50, basis: 30, sell: 22, purchased: 20, held: 20 };

test('50주 중 20주, 연말 61일과 일요일인 +31일을 달력 그대로 표시', () => {
  assert.deepEqual(superficialLoss(example), {
    window: { start: '2026-12-01', saleDate: '2026-12-31', end: '2027-01-30', earliest: '2027-01-31' },
    status: 'loss', matched: 20, totalLoss: 400, denied: 160, remaining: 240, acbAddition: 160,
  });
  assert.deepEqual(superficialLoss({ ...example, saleDate: '2024-02-29' })!.window,
    { start: '2024-01-30', saleDate: '2024-02-29', end: '2024-03-30', earliest: '2024-03-31' });
});

test('S, P, B가 각각 최소인 경우와 P 또는 B가 0인 경우', () => {
  for (const [purchased, held, count] of [[60, 55, 50], [10, 30, 10], [70, 25, 25], [0, 30, 0], [30, 0, 0]]) {
    const r = superficialLoss({ ...example, purchased, held })!;
    assert.deepEqual([r.matched, r.denied, r.remaining, r.acbAddition], [count, count * 8, 400 - count * 8, count * 8]);
  }
});

test('소수 주식과 소수 가격을 중간 반올림 없이 처리', () => {
  const r = superficialLoss({ ...example, shares: '.3', purchased: '.25', held: '.2', basis: 10.3, sell: 10.1 })!;
  assert.deepEqual([r.matched, r.totalLoss, r.denied, r.remaining, r.acbAddition], [0.2, 0.06, 0.04, 0.02, 0.04]);
});

test('이익·본전은 부인액과 ACB 가산액이 없고 잘못된 입력은 오류로 구분', () => {
  for (const sell of [30, 31]) {
    const result = superficialLoss({ ...example, sell })!;
    assert.deepEqual([result.matched, result.totalLoss, result.denied, result.remaining, result.acbAddition], [0, 0, 0, 0, 0]);
    const html = renderToStaticMarkup(createElement(LossResults, { result }));
    assert.ok(html.includes(sell === 31 ? 'does not apply to a sale at a gain' : c.even));
  }
  for (const saleDate of ['', '2026-02-29', '2026-04-31', '2026-1-2', '9999-12-31', '2026-01-01T00:00Z']) {
    assert.equal(superficialLoss({ ...example, saleDate }), null);
  }
  for (const key of ['shares', 'basis', 'sell', 'purchased', 'held']) {
    for (const value of ['', ' ', '-1', '1e3', '1,2', 'a', Infinity, NaN, 1e12 + 1]) {
      assert.equal(superficialLoss({ ...example, [key]: value }), null);
    }
    if (key !== 'purchased' && key !== 'held') assert.equal(superficialLoss({ ...example, [key]: 0 }), null);
  }
  assert.ok(renderToStaticMarkup(createElement(LossResults, { result: null })).includes(c.invalid));
});

test('매수·보유 0 입력은 정상, 빈칸이면 금액만 오류로 바뀌고 날짜는 유지', t => {
  const values = { ...example, shares: '50', basis: '30', sell: '22', purchased: '0', held: '0' };
  t.mock.method(React, 'useState', () => [values, () => {}]);
  const render = () => renderToStaticMarkup(createElement(Calculator));
  assert.doesNotMatch(render(), /aria-invalid="true"|avg-error|Example, share counts/);
  assert.ok(render().includes('<b>$0.00</b>'));
  values.held = '';
  const html = render();
  assert.ok(html.includes('aria-invalid="true"') && html.includes(c.invalid) && html.includes('2027-01-31'));
  assert.doesNotMatch(html, /\$400|<dl>/);
});

const base = 'https://local.test', path = '/en/tools/superficial-loss', url = base + path;
const views: string[] = [];
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
function stub(module: string, exports: unknown) {
  const id = require.resolve(module);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (group: string, l: string) => views.push(group + ':' + l) });
const page = require('../src/app/[locale]/tools/superficial-loss/page') as typeof import('../src/app/[locale]/tools/superficial-loss/page');
const renderPage = async () => renderToStaticMarkup(await page.default(props('en')));

test('ko·ja는 집계 전에 308 이동, canonical과 대체 주소는 en과 x-default만', async () => {
  const before = views.length;
  for (const locale of ['ko', 'ja']) {
    await assert.rejects(page.default(props(locale)), { digest: `NEXT_REDIRECT;replace;${path};308;` });
  }
  assert.equal(views.length, before);
  const meta = page.generateMetadata();
  assert.equal(meta.title, 'Superficial Loss Calculator — Canada’s 30-Day Rule and Denied Loss');
  assert.deepEqual(meta.alternates, { canonical: url, languages: { en: url, 'x-default': url } });
});

test('화면 입력 6개, CAD 예시, 출처 2건, 설명 3개 및 FAQ 4개와 구조화 자료 일치', async () => {
  const html = await renderPage();
  const body = html.replace(/<script.*?<\/script>/gs, '');
  assert.equal(views.at(-1), 'tools:en');
  assert.doesNotMatch(body, /NaN|Infinity|undefined|<form|aria-invalid="true"|50%|allowable capital loss|2027-02-01/i);
  assert.equal((body.match(/type="date"/g) ?? []).length, 1);
  assert.equal((body.match(/inputmode="decimal"/gi) ?? []).length, 5);
  assert.equal((body.match(/autocomplete="off"/gi) ?? []).length, 6);
  assert.deepEqual([...body.matchAll(/<input [^>]*value="([^"]*)"/g)].map(m => m[1]), ['2026-12-31', '50', '30', '22', '20', '20']);
  assert.deepEqual([...body.matchAll(/href="(https:\/\/[^"]+)"/g)].map(m => m[1]).filter(h => !h.startsWith(base)), [
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4037/capital-gains.html',
    'https://taxinterpretations.com/cra/severed-letters/2004-0073011e5',
  ]);
  assert.equal(c.explanations.length, 3);
  for (const text of [c.title, c.desc, c.hint, c.fees, c.currency, c.scope, ...c.explanations, WASH_COPY.en.privacy,
    'Example, share counts from CRA document 2004-0073011E5', 'Settlement date of the sale', 'First date outside the window',
    '2026-12-01', '2027-01-30', '2027-01-31', '<dd>$400.00</dd>', '<b>$160.00</b>', '<dd>$240.00</dd>', '<dd>20</dd>', '<dd>$160.00</dd>',
    'RBC and TD say the loss is generally permanently denied', 'administratively accepts', 'not tax advice', 'aria-live="polite"',
    'href="/en/tools/wash-sale"', WASH_COPY.en.app, '/app?from=seo_superficial&amp;l=en']) assert.ok(body.includes(text), text);
  const [app, faq] = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.deepEqual([app['@type'], app.url, app.inLanguage, app.offers.priceCurrency], ['WebApplication', url, 'en', 'CAD']);
  const visible = [...body.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(visible.map(([q]) => q), ['What is the formula for a partial superficial loss?', 'Do shares bought before the sale count?',
    'Trade date or settlement date?', 'What if I buy it back in my TFSA or RRSP?']);
  assert.deepEqual(visible, c.faq);
  assert.equal(faq['@type'], 'FAQPage');
  assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({
    '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
  })));
});

test('2027년 ET 자정부터 서버가 TSX 연말 안내만 제거', async t => {
  let now = Date.parse('2027-01-01T04:59:59.999Z');
  t.mock.method(Date, 'now', () => now);
  assert.equal(page.dynamic, 'force-dynamic');
  const before = await renderPage();
  for (const s of ['Wednesday, December 30', 'December 31', 'December 28', 'confirm with your broker']) assert.ok(before.includes(s));
  now++;
  const after = await renderPage();
  assert.doesNotMatch(after, /December 30|December 28|TSX/);
  assert.ok(after.includes('2026-12-31') && after.includes('2027-01-31'));
});

test('앱 안에서는 설치 안내만 제외', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  const html = await renderPage();
  assert.doesNotMatch(html, /seo_superficial|class="mv-app"/);
  assert.ok(html.includes('$160.00') && html.includes('/en/tools/wash-sale'));
});

test('영어 진입 링크 2곳, SEO 경로, 하단 띠, llms.txt, 입력 비저장·비전송', async () => {
  const layout = fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  assert.ok(seo.test(path) && isFoundingBarExcludedPath(path) && isFoundingBarExcludedPath('/tools/superficial-loss/'));
  assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  assert.ok(guide.includes(url));
  assert.equal(guide.split('/tools/superficial-loss').length - 1, 1);
  for (const tool of ['wash-sale', 'stock-profit']) {
    const hub = require(`../src/app/[locale]/tools/${tool}/page`);
    for (const locale of ['en', 'ko', 'ja']) {
      const html = renderToStaticMarkup(await hub.default(props(locale)));
      assert.equal(html.split(path).length - 1, locale === 'en' ? 1 : 0);
      assert.equal(html.includes('Filing in Canada? Superficial loss calculator'), locale === 'en');
    }
  }
  for (const file of ['src/app/[locale]/tools/superficial-loss/Calculator.tsx', 'src/lib/seo/superficialLoss.ts']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /fetch\(|localStorage|sessionStorage|URLSearchParams|QuoteFields|sendBeacon/);
  }
});

test('OG 글꼴 등록 및 1200 × 630 PNG 생성', async () => {
  assert.ok(fs.readFileSync('next.config.mjs', 'utf8').includes('/**/tools/superficial-loss/**'));
  const response: Response = await require('../src/app/[locale]/tools/superficial-loss/opengraph-image').default();
  assert.equal(response.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await response.arrayBuffer());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.equal(png.subarray(-8, -4).toString(), 'IEND');
});
