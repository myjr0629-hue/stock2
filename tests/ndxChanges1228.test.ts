import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ndx from '../src/data/ndx.json';
import annual from '../src/data/yearReturns2026.json';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
import { isNonTradingDay } from '../src/lib/marketCalendar';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { EP_LOCALES, mdName } from '../src/lib/seo/earningsPage';
import { NDX_COPY, ndxName } from '../src/lib/seo/ndxChanges';
import { longDate } from '../src/lib/seo/stockSplits';
import { moveText } from '../src/lib/seo/yearReturns';

const base = 'https://local.test', slug = 'nasdaq-100-changes', views: string[] = [];
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => views.push(g + '/' + l) });
stub('../src/services/redisClient', {});
stub('../src/services/intrinioClient', {});
const { isWhyTicker } = require('../src/services/whyPageService');
const page = require('../src/app/[locale]/nasdaq-100-changes/page') as typeof import('../src/app/[locale]/nasdaq-100-changes/page');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const render = async (l: string) => renderToStaticMarkup(await page.default(props(l)));
const plain = (s: string) => s.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
const symbols = (s: string) => [...s.matchAll(/<b>([A-Z]+)<\/b>/g)].map(m => m[1]);
const members = ndx.members.map(s => s.t);
const december = ['ANT', 'GM', 'HLT', 'KMB', 'MDLN', 'ALNY', 'CRWV', 'DXCM', 'MCHP', 'ODFL'];
const related = ['stock-splits-2027', 'sp500-stocks-2026', 'best-stocks-2026', 'dogs-of-the-dow-2027'];

test('현재 101종목·100개 회사·알파벳 2종, 2026년 마지막 편입·제외와 일치', () => {
  assert.equal(ndx.memberCount, 101);
  assert.equal(members.length, 101);
  assert.deepEqual(members, [...new Set(members)].sort());
  assert.deepEqual(ndx.members.filter(s => s.name.startsWith('Alphabet')).map(s => s.t), ['GOOG', 'GOOGL']);
  assert.equal(new Set(ndx.members.map(s => s.name.split(' (Class ')[0])).size, 100);
  assert.equal(ndx.companyCount, 100);
  assert.equal(ndx.changes.length, 13);
  const events = new Map<string, string[]>();
  const days = ndx.changes.map(r => r.effective).filter(Boolean);
  assert.ok(days.every(d => d!.startsWith('2026-')));
  assert.deepEqual(days, [...days].sort());
  for (const row of ndx.changes) for (const action of ['added', 'removed'] as const) {
    for (const { t } of row[action]) {
      const history = events.get(t) ?? [];
      assert.notEqual(history.at(-1)?.split('/')[1], action, t);
      events.set(t, [...history, row.effective + '/' + action]);
    }
  }
  assert.deepEqual(events.get('CRWV'), ['2026-06-22/added', '2026-12-21/removed']);
  assert.deepEqual(events.get('INSM'), ['2026-06-22/removed']);
  assert.equal(events.size, 32);
  for (const [t, history] of events) assert.equal(members.includes(t), history.at(-1)!.endsWith('/added'), t);
});

test('세 언어 제목·첫 칸·근거 등급·제외일 엇갈림·상표·앱과 관련 링크', async () => {
  const titles = { en: 'Nasdaq-100 Changes 2026: Stocks Added and Removed, Full List', ko: '나스닥100 편입·제외 종목 2026 — 전체 종목 리스트', ja: 'ナスダック100の入れ替え銘柄 2026 — 採用・除外と全銘柄一覧' };
  const periods = { en: ['January', 'Early Aug'], ko: ['1월 중', '8월 초'], ja: ['1月中', '8月上旬'] };
  for (const l of EP_LOCALES) {
    const c = NDX_COPY[l], html = await render(l), meta = await page.generateMetadata(props(l));
    assert.deepEqual(Object.keys(c).sort(), Object.keys(NDX_COPY.en).sort());
    assert.deepEqual(Object.keys(c.reasons).sort(), Object.keys(NDX_COPY.en.reasons).sort());
    assert.equal(meta.title, titles[l]);
    assert.equal(meta.alternates?.canonical, base + '/' + l + '/' + slug);
    for (const x of EP_LOCALES) assert.equal(meta.alternates?.languages?.[x], base + '/' + x + '/' + slug);
    assert.equal(meta.alternates?.languages?.['x-default'], base + '/en/' + slug);
    assert.doesNotMatch(html, /undefined|\bNaN\b|Infinity|125위|125位|Wikipedia|GitHub|Intrinio|100종목/i);
    const top = html.split('class="ndx-top">')[1].split('<div class="mv-app">')[0];
    assert.deepEqual(symbols(top), december);
    for (const x of [longDate('2026-12-21', l), mdName('2026-12-11', l), '101', '100', c.inTitle, c.outTitle]) assert.ok(plain(top).includes(x));
    if (l !== 'en') assert.match(plain(top), /미국 날짜|米国の日付/);
    const history = html.split('class="history">')[1].split('</table>')[0];
    const rows = [...history.matchAll(/<tr><td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)];
    assert.equal(rows.length, 13);
    rows.forEach((m, i) => {
      const r = ndx.changes[i];
      assert.deepEqual(symbols(m[2]), r.added.map(s => s.t));
      assert.deepEqual(symbols(m[3]), r.removed.map(s => s.t));
      assert.ok(m[4].length);
      if (r.effective) assert.equal(plain(m[1]), mdName(r.effective, l) + (r.confidence === 'two_third_party' ? '*' : ''));
      else {
        assert.equal(r.confidence, 'conflict');
        assert.equal(plain(m[1]), periods[l][r.removed[0].t === 'VSNT' ? 0 : 1]);
      }
    });
    for (const d of ['2026-01-09', '2026-01-14', '2026-08-04', '2026-08-05']) assert.ok(!html.includes(d) && !plain(html).includes(mdName(d, l)));
    assert.ok(plain(html).includes(longDate(ndx.checked, l)));
    assert.match(html, /Nasdaq-100.*Nasdaq, Inc\..*(unaffiliated|관계가 없습니다|関係ありません)/);
    assert.match(html, /Information only|정보 제공용|情報提供/);
    assert.ok(views.includes('ndx_changes/' + l));
    assert.equal(html.split('/app?from=seo_ndx&amp;l=' + l).length, 2);
    for (const route of [...related, 'my-2026']) assert.ok(html.includes(`href="/${l}/${route}"`));
  }
});

test('등락률 표 전 종목을 연간 파일과 대조, 결측은 사유만', async () => {
  const tickers = new Set(ndx.changes.flatMap(c => [...c.added, ...c.removed].map(s => s.t)));
  for (const l of EP_LOCALES) {
    const html = await render(l), c = NDX_COPY[l];
    assert.ok(plain(html).includes(longDate(annual.asOf, l)));
    const table = html.split('class="returns">')[1].split('</table>')[0];
    assert.deepEqual(symbols(table).slice(0, 10), december);
    const rows = [...table.matchAll(/<tr><td><b>(\w+)<\/b><\/td><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)];
    assert.equal(rows.length, tickers.size);
    assert.deepEqual(new Set(rows.map(m => m[1])), tickers);
    for (const [, t, status, cell] of rows) {
      const prices = annual.rows[t as keyof typeof annual.rows], value = plain(cell);
      if (t === 'CRWV' || t === 'VSNT') assert.equal(status, c.both);
      if (prices) assert.equal(value, moveText((Number(prices[1]) / Number(prices[0]) - 1) * 100), t);
      else {
        assert.ok(value.length);
        assert.doesNotMatch(value, /%/);
        if (t === 'ANT' || t === 'SPCX') assert.equal(value, c.ipo);
        assert.ok(!['MDLN', 'INSM', 'AZN'].includes(t), t);
      }
    }
  }
});

test('현재 목록 101개 이름·순서와 실제 /why/ 판정, 모바일 두 열·날짜 줄바꿈 방지', async () => {
  for (const l of EP_LOCALES) {
    const html = await render(l), list = html.split('class="ndx-grid members">')[1].split('</ul>')[0];
    assert.deepEqual(symbols(list), members);
    const links = [...html.matchAll(/href="(\/\w+\/why\/[^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(links, members.filter(isWhyTicker).map(t => `/${l}/why/${t}`));
    assert.ok(!links.includes(`/${l}/why/ANT`));
    for (const s of ndx.members) assert.ok(plain(list).includes(s.t + ndxName(s, l)));
    assert.ok(list.includes('Medline') && list.includes({ en: 'Apple', ko: '애플', ja: 'アップル' }[l]));
    assert.match(html, /repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(html, /table-layout:fixed/);
    assert.match(html, /word-break:keep-all/);
    assert.match(html, /\.date\{white-space:nowrap/);
    if (l === 'ja') assert.doesNotMatch(html.split('</script>')[1].replace(/<span class="date">.*?<\/span>/g, ''), /\d+月\d+日/);
  }
});

test('FAQ와 구조화 자료 일치, 2027년 셋째 금요일 다음 거래일', async () => {
  const afterFriday = (month: number) => {
    const day = new Date(Date.UTC(2027, month - 1, 15));
    const iso = () => day.toISOString().slice(0, 10);
    while (day.getUTCDay() !== 5) day.setUTCDate(day.getUTCDate() + 1);
    do { day.setUTCDate(day.getUTCDate() + 1); } while (isNonTradingDay(iso()));
    return iso();
  };
  assert.deepEqual([ndx.nextAnnual.nextQuarterlyEffective, ndx.nextAnnual.effective], [afterFriday(3), afterFriday(12)]);
  for (const l of EP_LOCALES) {
    const html = await render(l);
    const visible = [...html.matchAll(/<h3>([^<]+)<\/h3><p>(.*?)<\/p>/g)].map(m => [plain(m[1]), plain(m[2])]);
    assert.equal(visible.length, 5);
    const faq = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])['@graph'][0];
    assert.equal(faq['@type'], 'FAQPage');
    assert.deepEqual(faq.mainEntity, visible.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })));
    for (const m of [3, 12]) assert.ok(visible[1][1].includes(longDate(afterFriday(m), l)));
    assert.match(visible[1][1], /has not announced|공지한 일정은 아닙니다|公式発表ではありません/);
    for (const x of ['40', '15', mdName('2026-05-01', l), l === 'en' ? 'July 7' : mdName('2026-07-07', l), l === 'en' ? 'December 21' : mdName('2026-12-21', l)]) assert.ok(visible[2][1].includes(x));
  }
});

test('네이티브 앱에서 설치 칸 제외, 종목과 링크 유지', async t => {
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(require('@capacitor/core').Capacitor, 'isNativePlatform', () => true);
  for (const l of EP_LOCALES) {
    const html = await render(l);
    assert.doesNotMatch(html, /seo_ndx|class="mv-app"/);
    assert.ok(html.includes(`/${l}/why/AAPL`));
  }
});

test('SEO 경로·설치 띠·PV·사이트맵·llms·진입 링크 5개·글꼴 등록', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T12:00:00Z'));
  const layout = readFileSync('src/app/[locale]/layout.tsx', 'utf8');
  const seo = new RegExp(layout.match(/const isSeoRoute = \x2f(.*)\x2f\.test\(seoPath\)/)![1]);
  const guide = await (await require('../src/app/llms.txt/route').GET()).text();
  assert.ok(PV_GROUPS.includes('ndx_changes'));
  assert.ok(isFoundingBarExcludedPath('/' + slug + '/'));
  for (const l of EP_LOCALES) {
    const path = `/${l}/${slug}`;
    assert.ok(seo.test(path) && isFoundingBarExcludedPath(path) && guide.includes(base + path));
    assert.ok(!seo.test(path + '-extra') && !isFoundingBarExcludedPath(path + '-extra'));
    for (const route of [...related, 'market-hours']) {
      const hub = require(`../src/app/[locale]/${route}/page`);
      const html = renderToStaticMarkup(await hub.default(props(l)));
      assert.equal(html.split(`href="${path}"`).length - 1, 1, route);
    }
  }
  assert.ok(readFileSync('src/lib/seo/sitemap.ts', 'utf8').includes("langAlternates(base, '/nasdaq-100-changes')"));
  assert.ok(readFileSync('next.config.mjs', 'utf8').includes("'/**/nasdaq-100-changes/**': ['./src/assets/why/*.woff']"));
});
