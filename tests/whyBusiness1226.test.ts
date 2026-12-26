import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
const base = 'https://local.test';
const views: string[] = [];
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => { views.push(g + ':' + l); } });
const page = require('../src/app/[locale]/why/business/page');
const { PV_GROUPS } = require('../src/lib/marketing/pageViewHuman');

for (const l of ['en', 'ko', 'ja']) test('기업 안내 ' + l, async () => {
  const props = { params: Promise.resolve({ locale: l }) };
  const html = renderToStaticMarkup(await page.default(props));
  const meta = await page.generateMetadata(props);
  for (const n of ['149', '249', '399']) assert.ok(html.includes(n), n);
  assert.equal(html.split('mailto:contact@signumhq.com?subject=').length, 3);
  assert.ok(html.includes('FAQPage') && html.includes('The Motley Fool'));
  assert.equal(meta.alternates.canonical, `${base}/${l}/why/business`);
  assert.equal(meta.alternates.languages.ja, `${base}/ja/why/business`);
  assert.equal(meta.openGraph.images[0].url, `${base}/${l}/why/market/opengraph-image`);
  assert.ok(meta.robots.index);
  assert.ok(views.includes('biz:' + l) && PV_GROUPS.includes('biz'));
});
