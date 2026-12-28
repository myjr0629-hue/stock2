import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { isNonTradingDay } from '../src/lib/marketCalendar';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { EP_LOCALES } from '../src/lib/seo/earningsPage';
import { daysBetween, HOLDERS, OPENAI_CHECKED, OPENAI_COPY, PATHS } from '../src/lib/seo/openaiIpo';
import { longDate } from '../src/lib/seo/stockSplits';

const base = 'https://local.test', views: string[] = [];
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + '/' + l) });
stub('../src/services/redisClient', {});
stub('../src/services/intrinioClient', {});
const page = require('../src/app/[locale]/openai-ipo/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const plain = (s: string) => s.replace(/<style.*?<\/style>|<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");

test('신고서에서 첫 거래까지 일수', () => {
  assert.deepEqual(PATHS.map(p => [daysBetween(p.filed, p.traded), daysBetween(p.confidential, p.traded)]), [[24, 171], [23, 74]]);
  for (const p of PATHS) assert.ok(p.confidential < p.filed && p.filed < p.traded && !isNonTradingDay(p.traded));
});

test('세 언어 화면: 날짜는 미정, 보도와 회사 발표를 구분', async () => {
  for (const l of EP_LOCALES) {
    const c = OPENAI_COPY[l], html = renderToStaticMarkup(await page.default(props(l))), text = plain(html), meta = await page.generateMetadata(props(l));
    assert.deepEqual(Object.keys(c).sort(), Object.keys(OPENAI_COPY.en).sort());
    assert.ok(meta.title.length <= 65 && meta.description.length <= 170, `${l} ${meta.title.length}/${meta.description.length}`);
    assert.equal(meta.alternates.canonical, `${base}/${l}/openai-ipo`);
    assert.doesNotMatch(text + meta.title + meta.description, /undefined|NaN|null|Intrinio/);
    const top = plain(html.split('class="lock-top">')[1].split('</section>')[0]);
    assert.ok(top.includes(c.top) && top.includes(longDate(OPENAI_CHECKED, l)) && /Financial Times|파이낸셜타임스|フィナンシャル・タイムズ/.test(top));
    assert.match(text, /press report, not a company|언론 보도이며|報道によるもので/);
    for (const h of HOLDERS) for (const x of c.holders[h]) assert.ok(text.includes(x), x);
    for (const p of PATHS) assert.ok(text.includes(longDate(p.filed, l)) && text.includes(c.days(daysBetween(p.filed, p.traded))));
    const faq = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'][0];
    assert.deepEqual(faq.mainEntity.map((q: any) => q.name), c.faq.map(f => f[0]));
    for (const r of ['anthropic-lockup', 'spacex-lockup', 'nasdaq-100-changes', 'why/MSFT']) assert.ok(html.includes(`href="/${l}/${r}"`));
    assert.ok(html.includes('/app?from=seo_openai&amp;l=' + l) && views.includes('openai_ipo/' + l));
  }
});

test('경로 등록과 들어오는 링크', async () => {
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  assert.ok(PV_GROUPS.includes('openai_ipo'));
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  for (const l of EP_LOCALES) {
    const p = `/${l}/openai-ipo`;
    assert.ok(seo.test(p) && isFoundingBarExcludedPath(p) && guide.includes(base + p));
    for (const r of ['stock-splits-2027', 'nasdaq-100-changes', 'market-hours', 'anthropic-lockup', 'spacex-lockup'])
      assert.ok(renderToStaticMarkup(await require(`../src/app/[locale]/${r}/page`).default(props(l))).includes(`href="${p}"`), r);
  }
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/openai-ipo/**'"));
});
