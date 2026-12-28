import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { isNonTradingDay } from '../src/lib/marketCalendar';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { EP_LOCALES } from '../src/lib/seo/earningsPage';
import { dayMove, DONE, shares, SPCX_COPY, spcxState, STEPS, stepLabel } from '../src/lib/seo/spcxLockup';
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
const page = require('../src/app/[locale]/spacex-lockup/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const plain = (s: string) => s.replace(/<style.*?<\/style>|<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
const at = (d: string) => Date.parse(d + 'T17:00:00Z');

test('고정 날짜는 투자설명서(6/11) + 280·340·366일, 장기 락업 비율 합 100%', () => {
  const day = (n: number) => new Date(Date.parse('2026-06-11') + n * 86400e3).toISOString().slice(0, 10);
  assert.deepEqual([...new Set(STEPS.filter(s => s.date).map(s => s.date))], [280, 340, 366].map(day));
  const long = STEPS.filter(s => s.key !== 'musk');
  assert.equal(long.reduce((a, s) => a + s.pct, 0), 100);
  for (const s of long) assert.ok(Math.abs(s.max / s.pct - 17.6) < 0.01, s.key);
  assert.equal(new Date('2027-06-12T00:00:00Z').getUTCDay(), 6);
  assert.ok(!isNonTradingDay('2027-06-14'));
  for (const d of DONE) assert.ok(!isNonTradingDay(d.date), d.date);
  assert.deepEqual(DONE.map(d => +dayMove(d).toFixed(1)), [6.1, -4, -3.9, 0.4, -0.2, 1.2, -9.1, -0.4, 2.1]);
});

test('다음 해제: 실적 연동은 뒤의 고정 날짜가 지나면 함께 지난다', () => {
  const next = (d: string) => spcxState(at(d)).next?.key;
  assert.deepEqual(['2026-12-29', '2027-03-18', '2027-03-19', '2027-05-18', '2027-06-14'].map(next), ['q4', 'q4', 'd340', 'q1', 'q2']);
});

test('물량 표기와 세 언어 화면', async t => {
  assert.deepEqual([shares(351.9, 'ko'), shares(6400, 'ko'), shares(797.6, 'ja'), shares(59.1, 'ko'), shares(351.9, 'en'), shares(6400, 'en')],
    ['3억 5,190만 주', '64억 주', '7億9,760万株', '5,910만 주', '351.9M', '6.4B']);
  for (const d of ['2026-12-29', '2027-03-19', '2027-06-20']) {
    t.mock.method(Date, 'now', () => at(d));
    for (const l of EP_LOCALES) {
      const c = SPCX_COPY[l], html = renderToStaticMarkup(await page.default(props(l))), text = plain(html), meta = await page.generateMetadata(props(l));
      assert.deepEqual(Object.keys(c).sort(), Object.keys(SPCX_COPY.en).sort());
      assert.ok(meta.title.length <= 75 && meta.description.length <= 170, `${l} ${meta.title.length}/${meta.description.length}`);
      assert.equal(meta.alternates.canonical, `${base}/${l}/spacex-lockup`);
      assert.doesNotMatch(text + meta.title + meta.description, /undefined|NaN|null|Intrinio/);
      const { left, next } = spcxState(), top = plain(html.split('class="lock-top">')[1].split('</section>')[0]);
      assert.ok(next && top.includes(stepLabel(next, l)) && top.includes(shares(next.max, l)));
      assert.equal(top.includes(c.undated), !next.date);
      for (const s of left) assert.ok(text.includes(c.names[s.key][1]));
      for (const x of DONE) assert.ok(text.includes(longDate(x.date, l)) && text.includes(shares(x.max, l)));
      assert.match(text, /4 of (the )?9|4번은 오르고 5번은|4回は上昇、5回は/);
      assert.match(text, /not checked them against the filing|직접 대조하지 못했습니다|直接照合できていません/);
      const faq = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'][0];
      assert.deepEqual(faq.mainEntity.map((q: any) => q.name), c.faq.map(f => f[0]));
      for (const r of ['earnings/SPCX', 'why/SPCX', 'anthropic-lockup', 'nasdaq-100-changes']) assert.ok(html.includes(`href="/${l}/${r}"`));
      assert.ok(html.split('</style>')[0].includes('.lock-top b.long{') && !html.split('</style>')[0].includes('undefined'));
      assert.ok(html.includes('/app?from=seo_spcxlock&amp;l=' + l) && views.includes('spcx_lockup/' + l));
    }
  }
});

test('경로 등록과 들어오는 링크', async () => {
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  assert.ok(PV_GROUPS.includes('spcx_lockup'));
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  for (const l of EP_LOCALES) {
    const p = `/${l}/spacex-lockup`;
    assert.ok(seo.test(p) && isFoundingBarExcludedPath(p) && guide.includes(base + p));
    for (const r of ['stock-splits-2027', 'nasdaq-100-changes', 'market-hours', 'anthropic-lockup'])
      assert.ok(renderToStaticMarkup(await require(`../src/app/[locale]/${r}/page`).default(props(l))).includes(`href="${p}"`), r);
  }
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/spacex-lockup/**'"));
});
