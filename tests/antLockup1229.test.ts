import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { isNonTradingDay } from '../src/lib/marketCalendar';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { ANT_COPY, ANT_FILING, EVENTS, FIXED, lockupState, PAST, shares } from '../src/lib/seo/antLockup';
import { EP_LOCALES } from '../src/lib/seo/earningsPage';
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
const page = require('../src/app/[locale]/anthropic-lockup/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const plain = (s: string) => s.replace(/<style.*?<\/style>|<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
const at = (d: string) => Date.parse(d + 'T17:00:00Z');

test('고정 날짜는 투자설명서 날짜 + 27·48·62·76일, 마지막 기한은 180·365일, 모두 거래일', () => {
  const day = (n: number) => new Date(Date.parse('2026-11-18') + n * 86400e3).toISOString().slice(0, 10);
  assert.deepEqual(FIXED.map(s => s.date), [1, 27, 48, 62, 76].map(day));
  assert.deepEqual(EVENTS.filter(e => e.latest).map(e => e.latest), [180, 365].map(day));
  for (const s of FIXED) assert.ok(!isNonTradingDay(s.date), s.date);
  for (const e of EVENTS) if (e.days) assert.equal(e.days.length, e.times);
  const total = FIXED.reduce((a, s) => a + s.max, 0) + EVENTS.reduce((a, s) => a + s.max * s.times, 0);
  assert.ok(Math.abs(total - 15500) < 50, String(total));
});

test('다음 해제일은 뉴욕 날짜로 넘어간다', () => {
  assert.equal(lockupState(at('2026-12-29')).next?.date, '2027-01-05');
  assert.equal(lockupState(at('2027-01-05')).next?.date, '2027-01-05');
  assert.equal(lockupState(Date.parse('2027-01-06T04:30:00Z')).next?.date, '2027-01-05');
  assert.equal(lockupState(Date.parse('2027-01-06T05:30:00Z')).next?.date, '2027-01-19');
  assert.equal(lockupState(at('2027-02-03')).next, null);
});

test('물량 표기 세 언어', () => {
  assert.deepEqual(EP_LOCALES.map(l => [l, shares(303, l), shares(1700, l), shares(980, l)]).sort(), [
    ['en', '303M', '1.7B', '980M'], ['ja', '3億300万株', '17億株', '9億8,000万株'], ['ko', '3억 300만 주', '17억 주', '9억 8,000만 주'],
  ]);
  assert.equal(((PAST.close / PAST.before - 1) * 100).toFixed(1), '4.9');
});

test('세 언어 화면·제목·FAQ·원문 링크·한계 표시, 고정 날짜가 끝난 뒤에도 정상', async t => {
  for (const d of ['2026-12-29', '2027-02-03']) {
    t.mock.method(Date, 'now', () => at(d));
    for (const l of EP_LOCALES) {
      const c = ANT_COPY[l], html = renderToStaticMarkup(await page.default(props(l))), text = plain(html), meta = await page.generateMetadata(props(l));
      assert.deepEqual(Object.keys(c).sort(), Object.keys(ANT_COPY.en).sort());
      assert.ok(meta.title.length <= 75 && meta.description.length <= 170, `${l} ${meta.title.length}/${meta.description.length}`);
      assert.equal(meta.alternates.canonical, `${base}/${l}/anthropic-lockup`);
      assert.doesNotMatch(text + meta.title + meta.description, /undefined|NaN|null|Intrinio/);
      for (const s of FIXED) assert.ok(text.includes(longDate(s.date, l)) && text.includes(shares(s.max, l)));
      const top = plain(html.split('class="lock-top">')[1].split('</section>')[0]);
      assert.ok(top.includes(d === '2026-12-29' ? longDate('2027-01-05', l) : c.none));
      if (d === '2026-12-29') assert.match(top, /31%/);
      assert.equal(html.split('class="past"').length - 1, d === '2026-12-29' ? 2 : 5);
      assert.match(text, /not checked it against the filing|직접 대조하지 못했습니다|直接照合できていません/);
      assert.ok(html.includes(ANT_FILING));
      const faq = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'][0];
      assert.deepEqual(faq.mainEntity.map((q: any) => q.name), c.faq.map(f => f[0]));
      for (const x of c.faq) assert.ok(text.includes(x[1]));
      assert.ok(html.includes('/app?from=seo_antlock&amp;l=' + l));
      for (const r of ['earnings/ANT', 'why/ANT', 'nasdaq-100-changes', 'stock-splits-2027']) assert.ok(html.includes(`href="/${l}/${r}"`));
      assert.ok(views.includes('ant_lockup/' + l));
    }
  }
});

test('경로 등록과 들어오는 링크', async () => {
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  assert.ok(PV_GROUPS.includes('ant_lockup'));
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  for (const l of EP_LOCALES) {
    const p = `/${l}/anthropic-lockup`;
    assert.ok(seo.test(p) && !seo.test(p + 's') && isFoundingBarExcludedPath(p) && guide.includes(base + p));
    for (const r of ['stock-splits-2027', 'nasdaq-100-changes', 'market-hours'])
      assert.ok(renderToStaticMarkup(await require(`../src/app/[locale]/${r}/page`).default(props(l))).includes(`href="${p}"`), r);
  }
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/anthropic-lockup/**'"));
});
