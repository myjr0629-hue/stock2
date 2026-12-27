import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { JANUARY_COPY, JANUARY_RETURNS, januaryFaq, januaryScore, januarySeason, januaryStats, RUSSELL_RETURNS, type History } from '../src/lib/seo/januaryEffect';
import { MH_LOCALES } from '../src/lib/seo/marketHours';
import { EARLY_YEAR, signed } from '../src/lib/seo/santaRally';

const at = (day: string, time = '17:00') => Date.parse(`${day}T${time}:00Z`);
const s = januarySeason(at('2026-12-28'));
const spy = { dates: [s.base, s.days[0], s.last, '2027-02-09'], closes: [100, 101, 103, 120] };
const iwm = { dates: [s.base, s.days[0], s.last], closes: [200, 198, 204] };

test('지수 종가 재계산 합계·상승·평균·중간값·월별 순위와 소형주 비교', () => {
  const v = januaryStats(), sum = (xs: readonly number[]) => xs.reduce((x, y) => x + y, 0).toFixed(4);
  assert.deepEqual([JANUARY_RETURNS.length, RUSSELL_RETURNS.length, sum(JANUARY_RETURNS), sum(RUSSELL_RETURNS)], [76, 39, '81.7732', '28.8183']);
  assert.deepEqual([v.n, v.up, signed(v.avg), signed(v.median), v.rank], [76, 46, '+1.08%', '+1.57%', 5]);
  assert.deepEqual(v.months.map(x => Number(x.toFixed(2))), [1.08, -0.05, 0.97, 1.51, 0.38, 0.26, 1.29, 0.03, -0.70, 0.88, 1.82, 1.37]);
  assert.deepEqual(v.months.map((x, i) => [i + 1, x]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(v => v[0]), [11, 4, 12, 7, 1]);
  const row = (g: typeof v.all) => [g.start, g.wins, g.n, signed(g.small), signed(g.large)];
  assert.deepEqual(row(v.all), [1988, 16, 39, '+0.74%', '+0.68%']);
  assert.deepEqual(row(v.recent), [2007, 8, 20, '−0.12%', '+0.18%']);
  assert.deepEqual(EARLY_YEAR.jan, { up: { n: 45, rose: 39, avg: 12.1 }, down: { n: 30, rose: 18, avg: 2.1 } });
  assert.match(readFileSync('src/lib/seo/januaryEffect.ts', 'utf8'), /EARLY_YEAR\.jan/);
});

test('미국 날짜 기준 시즌·장중·마감·다음 해 전환', () => {
  assert.deepEqual([s.year, s.base, s.days[0], s.last, s.days.length, s.holidays],
    [2027, '2026-12-31', '2027-01-04', '2027-01-29', 19, ['2027-01-01', '2027-01-18']]);
  for (const day of ['2026-12-28', '2027-01-01', '2027-01-04']) assert.deepEqual(januaryScore(s, spy, at(day)), { state: 'before' });
  for (const now of [at('2027-01-05'), at('2027-01-29', '20:59')]) {
    const score = januaryScore(s, spy, now, iwm);
    assert.ok('pct' in score && score.iwm !== null);
    assert.deepEqual([score.state, score.date, signed(score.pct), signed(score.iwm)], ['running', '2027-01-04', '+1.00%', '−1.00%']);
  }
  for (const now of [at('2027-01-29', '21:01'), at('2027-02-10'), at('2027-12-01', '04:59')]) {
    const score = januaryScore(januarySeason(now), spy, now);
    assert.ok('pct' in score);
    assert.deepEqual([score.state, score.date, signed(score.pct), score.iwm], ['done', s.last, '+3.00%', null]);
  }
  const next = at('2027-12-15');
  assert.equal(januarySeason(next).year, 2028);
  assert.deepEqual(januaryScore(januarySeason(next), spy, next), { state: 'before' });
});

test('기준일·마지막 종가 결측, 길이 불일치, 잘못된 가격, 두 ETF 날짜 불일치', () => {
  const now = at('2027-02-10');
  for (const h of [null, { dates: [s.base, s.days[0]], closes: [100, 101] }, { dates: [s.last], closes: [103] },
    { dates: spy.dates, closes: [100, 101, 103] }, ...[0, NaN, Infinity, -1].map(x => ({ dates: [s.base, s.last], closes: [100, x] }))]) {
    assert.deepEqual(januaryScore(s, h, now, iwm), { state: 'pending' });
    assert.deepEqual(januaryScore(s, spy, now, h), januaryScore(s, spy, now));
  }
  assert.deepEqual(januaryScore(s, null, at('2027-01-05')), { state: 'pending' });
});

const base = 'https://local.test', views: string[] = [], cache = new Map<string, number>();
let history: Record<string, History> = {};
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (group: string, l: string) => views.push(group + '/' + l) });
stub('../src/services/intrinioClient', { getCloseHistory: async (t: string) => history[t] ?? null });
// 연간 자료가 새해에 갱신되어도 기준일 전과 확정 뒤를 각각 검사한다.
const annual = require('../src/data/yearReturns2026.json');
const snapshot = { ...annual, asOf: '2026-12-24', spy: [0, 100], etfs: { ...annual.etfs, IWM: [0, 200] } };
stub('../src/data/yearReturns2026.json', snapshot);
stub('next/cache', { unstable_cache: (read: () => Promise<number>, parts: string[]) => async () => {
  const key = parts.join('/');
  if (!cache.has(key)) cache.set(key, await read());
  return cache.get(key);
} });
const page = require('../src/app/[locale]/january-effect/page') as typeof import('../src/app/[locale]/january-effect/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const render = async (l: string) => renderToStaticMarkup(await page.default(props(l)));
const routes = ['santa-rally', 'market-hours', 'sp500-forecast-2027', 'dogs-of-the-dow-2027'];

test('세 언어 제목·키·검색 주소·첫 칸·표·거래일·화면 FAQ와 FAQPage 일치', async t => {
  t.mock.method(Date, 'now', () => at('2026-12-28'));
  const titles = { en: 'January Effect 2027: Does It Still Work? S&P 500 and Small Caps by Year',
    ko: '1월 효과 2027 — 주식은 1월에 정말 오를까? (1951년부터 기록)', ja: '米国株の1月効果（アノマリー）2027 — 1951年からの実績' };
  for (const l of MH_LOCALES) {
    const html = await render(l), meta = await page.generateMetadata(props(l));
    assert.deepEqual(Object.keys(JANUARY_COPY[l]).sort(), Object.keys(JANUARY_COPY.en).sort());
    assert.equal(meta.title, titles[l]);
    assert.equal(meta.alternates?.canonical, base + '/' + l + '/january-effect');
    for (const lang of MH_LOCALES) assert.equal(meta.alternates?.languages?.[lang], base + '/' + lang + '/january-effect');
    assert.equal(meta.alternates?.languages?.['x-default'], base + '/en/january-effect');
    assert.match(html, /data-state="before"/);
    assert.doesNotMatch(html, /undefined|NaN|Infinity/);
    const answer = html.split('class="jan-now">')[1].split('</div>')[0];
    for (const n of [16, 39, 8, 20]) assert.ok(answer.includes(String(n)));
    assert.equal(html.match(/<rect /g)?.length, 76);
    assert.equal(html.match(/<title>\d{4} · [^<]+%<\/title>/g)?.length, 76);
    assert.equal(html.match(/class="jan-bar"/g)?.length, 12);
    assert.equal(html.match(/style="[^"]*right:100%/g)?.length, 2);   // 2월·9월 막대는 기준선 왼쪽
    const table = html.split('class="comparison">')[1].split('</table>')[0];
    assert.equal(table.match(/<td>/g)?.length, 10);
    assert.match(table, /2026.*\+1\.37%.*\+5\.31%.*2017/);
    const faq = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'][0];
    const visible = [...html.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(m => [m[1], m[2]].map(x => x.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&')));
    assert.equal(visible.length, 5);
    assert.deepEqual(visible, januaryFaq(l, s));
    assert.equal(faq['@type'], 'FAQPage');
    assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })));
    for (const v of Object.values(EARLY_YEAR.jan)) for (const x of [v.rose, v.n, signed(v.avg, 1)]) assert.ok(visible[3][1].includes(String(x)));
    if (l === 'ja') {
      assert.match(visible[4][1], /米国の日付/);
      for (const day of [1, 4, 18]) assert.ok(html.includes(`<span class="date">1月${day}日`));
    }
    if (l === 'ko') assert.match(visible[4][1], /미국 날짜.*1월 4일.*1월 1일.*1월 18일/);
    for (const route of [...routes, 'my-2026']) assert.ok(html.includes(`href="/${l}/${route}"`));
    assert.equal(html.split(`/app?from=seo_january&amp;l=${l}`).length - 1, 1);
    assert.ok(views.includes('january_effect/' + l));
  }
});

test('종가 이력이 20거래일 뒤 밀려나도 두 ETF의 확정 성적 유지, 결측은 다시 조회', async t => {
  let now = at('2027-01-05');
  t.mock.method(Date, 'now', () => now);
  cache.clear();
  history = {};
  assert.match(await render('ko'), /data-state="pending"/);
  history = { SPY: spy };
  const single = await render('ko');
  assert.match(single, /data-state="running".*SPY \+1\.00%/s);
  assert.doesNotMatch(single, /IWM/);
  history = { SPY: spy, IWM: iwm };
  assert.match(await render('ja'), /SPY \+1\.00%.*IWM −1\.00%/s);
  now = at('2027-01-29', '22:00');
  history = { SPY: { dates: [s.last], closes: [103] }, IWM: { dates: [s.last], closes: [204] } };
  assert.match(await render('en'), /data-state="done".*SPY \+3\.00%.*IWM \+2\.00%/s);
  now = at('2027-02-10');
  history = {};
  assert.match(await render('ko'), /data-state="done".*SPY \+3\.00%.*IWM \+2\.00%/s);
  now = at('2027-12-15');
  assert.match(await render('ja'), /data-state="before".*2028/s);
  cache.clear();
});

test('연간 성적표는 기준일이 정확히 일치할 때만 사용', async t => {
  t.mock.method(Date, 'now', () => at('2027-02-10'));
  history = { SPY: { dates: [s.last], closes: [103] }, IWM: { dates: [s.last], closes: [204] } };
  try {
    assert.match(await render('ko'), /data-state="pending"/);
    snapshot.asOf = s.base;
    assert.match(await render('ko'), /data-state="done".*SPY \+3\.00%.*IWM \+2\.00%/s);
  } finally {
    history = {};
    snapshot.asOf = '2026-12-24';
    cache.clear();
  }
});

test('앱 안에서 설치 칸만 제외', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const l of MH_LOCALES) {
    const html = await render(l);
    assert.doesNotMatch(html, /seo_january|class="mv-app"/);
    assert.ok(html.includes(JANUARY_COPY[l].appT) === false && html.includes(`/${l}/santa-rally`));
  }
});

test('진입 링크·레이아웃·설치 띠·집계·사이트맵·llms·공유 글꼴', async t => {
  t.mock.method(Date, 'now', () => at('2026-12-28'));
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  assert.ok(PV_GROUPS.includes('january_effect'));
  for (const l of MH_LOCALES) {
    const path = `/${l}/january-effect`;
    assert.ok(seo.test(path) && guide.includes(base + path) && isFoundingBarExcludedPath(path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    for (const route of routes) {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.equal(html.split(`href="${path}"`).length - 1, 1, route);
    }
  }
  assert.ok(isFoundingBarExcludedPath('/january-effect/'));
  assert.ok(readFileSync('src/lib/seo/sitemap.ts', 'utf8').includes("langAlternates(base, '/january-effect')"));
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/january-effect/**': ['./src/assets/why/*.woff']"));
});
