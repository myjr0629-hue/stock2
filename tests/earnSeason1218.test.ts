// 오프라인. 실제 캘린더 출구 → 페이지·사이트맵·단일 종목 카드·이번 주.
import assert from 'node:assert/strict';
import { fromMain } from './helpers/fromMain';
import { renderToStaticMarkup } from 'react-dom/server';
import { cachedEvidence } from '../src/lib/ai/tacticalPrompt';
import { stockReleasePending } from '../src/lib/app/watchlistInsights';
import { earningsObservationKey } from '../src/lib/earnings/earningsImplied';
import { EARNINGS_INDEX_NAMES } from '../src/lib/seo/earningsIndex';

const now = Date.parse('2026-12-18T14:00:00Z');
const original = Date.now;
Date.now = () => now;
const stub = (path: string, exports: object) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
};
const date = '2027-01-15';
const row = (ticker: string, day = date) => ({
  ticker, date: day, hour: 'amc', etTime: '17:15', quarter: 4, year: 2026, epsEstimate: 0, revenueEstimate: 12.3e9,
});
const banks = ['JPM', 'C', 'WFC'];
let calendar = {
  ok: true, generatedAt: new Date(now).toISOString(), rows: banks.map(t => row(t)),
  pageRows: [{ ...row('DAL'), hour: '' }, row('SHOP', '2027-01-27'), row('BRK-B', '2027-01-06'), row('ALNY', '2027-01-20'),
    row('ADBE', '2026-11-01'), row('APO', '2027-02-30'), row('ZZZZ')],
};
const cell = { p: 5.1, f: '2027-01-22', e: '2027-01-22', b: 'eod', s: '2026-12-17' };
const pack = { v: 1, at: now, day: '2026-12-18', cells: { ['JPM|' + date]: cell, ['SPCX|' + date]: cell } };
const queried: string[] = [];
const frozen = new Map();
const frozenReads: string[] = [];
const amcKey = earningsObservationKey('JPM', date, false);
const observation = { first: cell.f, checkedAt: now - 7200000,
  im: { def: 'atm-straddle-mid/1', pct: cell.p, expiry: cell.e, basis: cell.b, session: cell.s } };
const shopDate = '2026-11-03';
const shopKey = earningsObservationKey('SHOP', shopDate, true);
const shopObservation = { first: '2026-11-06', checkedAt: Date.parse('2026-10-30T21:00:00Z'),
  im: { def: 'atm-straddle-mid/1', pct: 9.4, expiry: '2026-11-06', basis: 'eod', session: '2026-10-30' } };
let writes = 0;
const get = (k: string) => k === shopKey ? shopObservation : k === amcKey ? observation
  : k === 'market:earnings-calendar:v4' ? calendar : k === 'earnings:implied:v1' ? pack : null;
stub('../src/services/redisClient', {
  getFromCache: async (k: string) => get(k), mgetFromCache: async (ks: string[]) => ks.map(get),
  mgetFromCacheStrict: async (ks: string[]) => ks.map(get),
  setInCache: async () => { writes++; throw Error('unexpected write'); },
});
stub('../src/services/frozenExpectedService', {
  readFrozenExpected: async (rows: {ticker:string}[], _now: number, opts: { persist: boolean }) => {
    if (!opts.persist) frozenReads.push(...rows.map(r => r.ticker));
    return frozen;
  },
});
let intrinio = 0;
stub('../src/services/eodSnapshot', { readEodCloses: async () => null });
stub('../src/services/intrinioClient', {
  getOptionExpirationsEodIntrinio: async () => { intrinio++; return [date, cell.f]; },
  getOptionChainSnapshotIntrinio: async () => { intrinio++; return null; },
});
stub('../src/services/earningsActualsService', { readActualRecords: async () => new Map(), recordMapKey: (t: string, d: string) => t + '|' + d });
stub('../src/services/structureService', {
  structureV3Key: (ticker: string) => ticker, structureLastGoodKey: (ticker: string) => ticker + ':last',
  peekStructureLevelsDetailed: async () => null,
});
const moves = require('../src/services/impliedMoveService');
const readMoves = moves.readImpliedMoveRows;
let monthlyProbes = 0;
moves.readImpliedMoveRows = (rows: { ticker: string }[], today: string, opts: { probeMonthly?: boolean }) => {
  if (opts?.probeMonthly) monthlyProbes++;
  queried.push(...rows.map(r => r.ticker));
  return readMoves(rows, today, opts);
};
stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
let calls = 0;
globalThis.fetch = async () => { calls++; throw Error('unexpected external request'); };
const cal = require('../src/services/earningsCalendarService');
const ep = require('../src/lib/seo/earningsPage');
const snapshots = require('../src/services/earningsPageService');
const page = require('../src/app/[locale]/earnings/[symbol]/page');
const hub = require('../src/app/[locale]/earnings/page');
const weekSvc = require('../src/services/earningsWeekService');
const { readOneStockCard } = require('../src/services/oneStockCard');
const sitemap = require('../src/app/sitemap').default;
const props = (locale: string, symbol: string) => ({ params: Promise.resolve({ locale, symbol }) });
const sticky = (tree: any) => require('react').Children.toArray(tree.props.children)
  .find((node: any) => node.type === require('../src/components/seo/EarningsAppBar').default).props.line;

// 공통 캘린더에도 있는 확장 종목. 실제 API 출구와 상세가 같은 저장본을 읽는다.
async function checkStoredMove() {
  const { GET } = require('../src/app/api/market/earnings-calendar/route');
  const compare = async (expected: number | null) => {
    snapshots._resetEarningsPageMemo();
    const snap = await snapshots.readEarningsPageSnapshot();
    const view = ep.buildEarningsPageView('SPCX', snap);
    const res = await GET(new Request('https://local.test/api/market/earnings-calendar?scope=calendar'));
    assert.equal(res.status, 200);
    const app = (await res.json()).rows.find((r: any) => r.ticker === 'SPCX').implied;
    assert.equal(app?.pct ?? null, expected);
    assert.equal(view.implied?.pct ?? null, expected);
    assert.equal(view.implied?.expiry, app?.expiry);
    assert.equal(view.implied?.session, app?.session);
    const html = renderToStaticMarkup(await page.default(props('ko', 'SPCX')));
    assert.ok(html.includes('data-implied="' + (expected ?? '') + '"'));
    if (expected != null) assert.ok(html.includes('±' + expected + '%'));
    assert.doesNotMatch(html, /실적 발표 후 예상 vs 실제 알림/);
  };
  cal._resetEarningsCalendarMemo();
  await compare(5.1);
  assert.ok(frozenReads.includes('SPCX'));
  pack.cells['SPCX|' + date] = { ...cell, f: date };
  await compare(null);
  pack.cells['SPCX|' + date] = cell;
  Date.now = () => Date.parse('2027-01-15T21:15:00Z');
  pack.at = Date.now();
  pack.day = date;
  await compare(null); // 고정 시각 뒤에는 고정값이 없는 묶음 수치로 대체하지 않는다.
  frozen.set('SPCX|' + date, { ticker: 'SPCX', date, hour: 'amc', pct: 4.3, method: 'weekly', expiry: cell.e, session: date, basis: 'eod' });
  await compare(4.3);
  frozen.set('SPCX|' + date, { ...frozen.get('SPCX|' + date), method: undefined, expiry: '2027-02-19' });
  await compare(4.3);
  assert.equal(ep.buildEarningsPageView('SPCX', await snapshots.readEarningsPageSnapshot()).implied.basis, null);
  frozen.clear();
  Date.now = () => now;
  pack.at = now;
  pack.day = '2026-12-18';
  snapshots._resetEarningsPageMemo();
  cal._resetEarningsCalendarMemo();
}

// 공통 묶음에 SHOP이 없는 경우에도 앱 캘린더와 상세는 같은 전용 저장값을 읽는다.
async function checkShopMove() {
  const { GET } = require('../src/app/api/market/earnings-calendar/route');
  const { _resetCalendarOnlyImpliedMemo } = require('../src/services/earningsCalendarOnlyService');
  Date.now = () => Date.parse('2026-10-31T16:00:00Z');
  pack.at = Date.now();
  pack.day = '2026-10-31';
  calendar = { ok: true, generatedAt: new Date(Date.now()).toISOString(), rows: [row('JPM')],
    pageRows: [{ ...row('SHOP', shopDate), hour: 'bmo' }, row('SHOP', '2027-01-27'), row('DAL', shopDate)] };
  cal._resetEarningsCalendarMemo();
  _resetCalendarOnlyImpliedMemo();
  const res = await GET(new Request('https://local.test/api/market/earnings-calendar?scope=calendar'));
  assert.equal(res.status, 200);
  const app = (await res.json()).rows.find((r: any) => r.ticker === 'SHOP' && r.date === shopDate);
  assert.equal(app.implied.pct, 9.4);
  _resetCalendarOnlyImpliedMemo();
  queried.length = 0;
  snapshots._resetEarningsPageMemo();
  const snap = await snapshots.readEarningsPageSnapshot();
  const view = ep.buildEarningsPageView('SHOP', snap);
  assert.equal(view.next.date, shopDate);
  assert.equal(view.implied?.pct, app.implied.pct);
  assert.equal(view.implied.expiry, app.implied.expiry);
  assert.equal(view.implied.session, app.implied.session);
  assert.deepEqual(queried, ['SHOP']);
  assert.equal(monthlyProbes, 0);
  assert.equal(ep.buildEarningsPageView('DAL', snap).implied, null);
  assert.equal(ep.buildEarningsPageView('SHOP', snap, Date.parse('2026-11-04T16:00:00Z')).implied, null);
  for (const locale of ['ko', 'en', 'ja']) {
    const html = renderToStaticMarkup(await page.default(props(locale, 'SHOP')));
    assert.ok(html.includes('data-implied="9.4"') && html.includes('±9.4%'));
  }
  // 첫 만기와 다른 관측은 전용 경로가 거절한다. 같은 날짜의 공통 묶음으로 대체하면 안 된다.
  shopObservation.first = '2026-11-04';
  pack.cells['SHOP|' + shopDate] = { ...cell, f: '2026-11-06', e: '2026-11-06', s: '2026-10-30' };
  _resetCalendarOnlyImpliedMemo();
  snapshots._resetEarningsPageMemo();
  assert.equal(ep.buildEarningsPageView('SHOP', await snapshots.readEarningsPageSnapshot()).implied, null);
}

async function checkExistingPages() {
  const id = require.resolve('../src/lib/seo/earningsPage');
  const service = require.resolve('../src/services/earningsPageService');
  const current = require.cache[id]!;
  const currentService = require.cache[service]!;
  const mainEp = fromMain('src/lib/seo/earningsPage.ts');
  let mainPage;
  try {
    stub(id, mainEp);
    stub(service, fromMain('src/services/earningsPageService.ts'));
    mainPage = fromMain('src/app/[locale]/earnings/[symbol]/page.tsx');
  } finally {
    require.cache[id] = current;
    require.cache[service] = currentService;
  }
  assert.deepEqual(ep.EARNINGS_PAGE_TICKERS, mainEp.EARNINGS_PAGE_TICKERS);
  for (const ticker of mainEp.EARNINGS_PAGE_TICKERS) {
    for (const locale of ['ko', 'en', 'ja']) {
      const input = props(locale, ticker);
      // 예상 변동폭·채점이 없던 종목은 추정치를 본문에 보이고 색인한다(12/24) — 그 밖의 화면은 그대로여야 한다
      if (ep.buildEarningsPageView(ticker, await snapshots.readEarningsPageSnapshot()).showEstimates) {
        assert.match(renderToStaticMarkup(await page.default(input)), /data-indexable="1"[\s\S]*<p class="ep-sub">EPS \$/);
        assert.equal((await page.generateMetadata(input)).robots.index, true);
        continue;
      }
      const actual = await page.default(input);
      const before = await mainPage.default(input);
      assert.equal(renderToStaticMarkup(actual), renderToStaticMarkup(before), ticker + ' ' + locale);
      assert.equal(sticky(actual), sticky(before));
      const { robots, ...meta } = await page.generateMetadata(input), { robots: old, ...mainMeta } = await mainPage.generateMetadata(input);
      assert.deepEqual(meta, mainMeta);
      assert.equal(robots.index, old.index);
    }
  }
}

// 실제 단추의 클릭 콜백까지 실행하고 공유 API와 훅만 대체한다.
async function checkShare(tree: any, path: string) {
  const React = require('react');
  const share = require('../src/lib/share/share');
  const { EarningsWeekShare } = require('../src/components/share/EarningsWeekShare');
  const find = (node: any): any => node?.type === EarningsWeekShare ? node
    : React.Children.toArray(node?.props?.children).map(find).find(Boolean);
  const saved = { useState: React.useState, useEffect: React.useEffect, useRef: React.useRef };
  const send = share.shareOrCopy;
  let url = '';
  try {
    Object.assign(React, { useState: () => [false], useEffect: () => {}, useRef: (current: unknown) => ({ current }) });
    share.shareOrCopy = async (data: any) => { url = data.url; return 'shared'; };
    const button = EarningsWeekShare(find(tree).props).props.children[0];
    await button.props.onClick();
    assert.equal(url, share.SHARE_ORIGIN + path);
  } finally {
    Object.assign(React, saved);
    share.shareOrCopy = send;
  }
}

async function run() {
  // 12/18 JPM·C·WFC 2027-01-14 회사 공지(bmo)가 확정 목록에 들어갔다 — 이 시험의 은행 행은 가상의 amc 고정 자료라 확정 덮기를 끈다.
  cal._setConfirmedListsForTest({ confirmed: [], pending: [] });
  const response = cal.withConfirmedDates(calendar);
  const mainCal = fromMain('src/services/earningsCalendarService.ts');
  mainCal._setConfirmedListsForTest({ confirmed: [], pending: [] });
  const { pageRows, ...common } = calendar;
  assert.deepEqual(response, mainCal.withConfirmedDates(common));
  const jpmRow = response.rows.find((r: any) => r.ticker === 'JPM');
  assert.equal(jpmRow.hour, 'amc');
  assert.equal(response.pageRows, undefined);
  const card = (await readOneStockCard(now, () => now)).card;
  assert.deepEqual(card, { ticker: 'JPM', date, hour: 'amc', etTime: '17:15', pct: 5.1 });
  const { earningsEventObservation } = require('../src/services/earningsMonthlyProbe');
  const observed = await earningsEventObservation('JPM', date, jpmRow.hour === 'bmo',
    { underlyingPrice: 150 }, true, undefined, { save: false });
  assert.equal(observed.first, '2027-01-22');
  assert.equal(observed.im.pct, 5.1);
  assert.equal(intrinio, 0);
  const jpm = await page.generateMetadata(props('en', 'JPM'));
  assert.match(jpm.title, /After the Close \(est\.\)/);
  assert.match(jpm.description, /after the close/);
  assert.equal(jpm.openGraph.title, jpm.title);

  const at = new Date('2026-12-18T16:00:00Z');
  const tmo = { ...row('TMO', '2026-12-18'), hour: 'bmo', etTime: '07:00' };
  const input = { ...calendar, generatedAt: at.toISOString(), rows: [tmo], pageRows: [row('DAL', tmo.date)] };
  assert.equal(stockReleasePending(cal.withConfirmedDates(input).rows[0], at.getTime()), false);
  const evidence = cachedEvidence(null, null, input, at);
  assert.match(evidence.stockEvents.find(e => e.ticker === 'TMO')!.text, /07:00 ET.*released; actuals unavailable/);
  assert.ok(!evidence.stockEvents.some(e => e.ticker === 'DAL'));

  assert.equal(EARNINGS_INDEX_NAMES.size, 518);
  const universe = cal.earningsCalendarUniverse();
  assert.equal(universe.size, 167);
  assert.equal([...EARNINGS_INDEX_NAMES.keys()].filter(t => !universe.has(t)).length, 381);
  assert.equal(ep.EARNINGS_PAGE_TICKERS.length, 162);
  const extra = Array.from(EARNINGS_INDEX_NAMES.keys()).filter(ep.isDatePage);
  assert.ok([...EARNINGS_INDEX_NAMES.keys()].every(ep.isEarningsPageTicker));
  assert.equal(extra.length, 382);
  assert.ok(extra.every(t => !ep.showActualsGuidance(t)));
  assert.ok(ep.EARNINGS_PAGE_TICKERS.every(ep.showActualsGuidance));
  const snap = await snapshots.readEarningsPageSnapshot(now);
  assert.equal(snap.cells['DAL|' + date], undefined);
  assert.equal(snap.next.SHOP[0].hour, 'amc');
  assert.equal(snap.next.DAL[0].hour, '');
  assert.equal(snap.next.DAL[0].etTime, undefined);
  await checkExistingPages();
  const entries = await sitemap();
  const urls = new Map(entries.map((x: any) => [new URL(x.url).pathname, x]));
  assert.equal(urls.size, entries.length);
  const titles = new Set<string>();
  for (const locale of ['en', 'ja', 'ko']) {
    for (const t of ['DAL', 'BRK-B', 'SHOP', 'ALNY']) {
      const p = props(locale, t);
      const meta = await page.generateMetadata(p);
      const hit: any = urls.get('/' + locale + '/earnings/' + t);
      assert.equal(meta.robots.index, true);
      assert.equal(meta.alternates.canonical, hit.url);
      assert.deepEqual(meta.alternates.languages, hit.alternates.languages);
      assert.ok(!titles.has(meta.title)); titles.add(meta.title);
      const detail = await page.default(p);
      const html = renderToStaticMarkup(detail);
      assert.ok(html.includes('Q4 FY26 · EPS $0.00') && html.includes('$12.3B'));
      assert.ok(html.includes('data-implied=""') && html.includes('/app?from=seo_'));
      const copy = ep.EP_COPY[locale];
      assert.ok(html.includes(copy.moveUnavailable));
      assert.ok(!html.includes(copy.moveNone));
      assert.doesNotMatch(html, /발표가 가까워|発表が近づ|it appears as the report approaches|실적 발표 후 예상 vs 실제 알림|予想vs実際を通知|expected-vs-actual alerts/);
      assert.notEqual(sticky(detail), copy.stickyLine(t));
      if (t === 'DAL') {
        assert.match(meta.title, /Delta Air Lines/);
        assert.doesNotMatch(meta.title + meta.description, /After the Close|after the close|장 마감 후|引け後/);
        const when = html.match(/class="ep-date">([^<]*)/)![1];
        assert.ok(when.includes(({ ko: '시각 미정', ja: '時刻未定', en: 'time not set' } as any)[locale]));
        assert.doesNotMatch(when, /17:15/);
        assert.ok(html.includes(ep.EP_COPY[locale].estTag));
        assert.ok(html.includes('overflow-wrap:anywhere') && html.includes('grid-template-columns:minmax(0,1fr)'));
      }
    }
    for (const t of ['APO','ADBE','AZO']) {
      assert.equal((await page.generateMetadata(props(locale, t))).robots.index, false);
      assert.ok(!urls.has('/' + locale + '/earnings/' + t));
    }
  }
  assert.ok(!queried.some(t => extra.includes(t)));
  // 확장 종목만 있을 때 기존 허브·이번 주·제목·목록은 그대로다.
  const reset = () => { snapshots._resetEarningsPageMemo(); weekSvc._resetEarningsWeekMemo(); };
  const root = require('../src/app/[locale]/earnings-week/page');
  const en = { params: Promise.resolve({ locale: 'en' }) };
  const normal = calendar;
  calendar = { ...calendar, rows: [row('ZZZ', '2026-12-18'), row('JPM', '2026-12-18')],
    pageRows: [row('DAL', '2026-12-18'), row('SHOP', '2026-12-22')] };
  reset();
  const rootTree = await root.default(en);
  await checkShare(rootTree, '/en/earnings-week');
  const rootHtml = renderToStaticMarkup(rootTree);
  const mainWeekSvc = fromMain('src/services/earningsWeekService.ts');
  assert.deepEqual(await weekSvc.getEarningsWeek({ calendarOnly: true }), await mainWeekSvc.getEarningsWeek({ calendarOnly: true }));
  const mainWeek = fromMain('src/app/[locale]/earnings-week/page.tsx');
  assert.equal(rootHtml, renderToStaticMarkup(await mainWeek.default(en)));
  assert.deepEqual(await root.generateMetadata(en), await mainWeek.generateMetadata(en));
  const pending = rootHtml.match(/class="ew-pend">([\s\S]*?)<\/p>/)![1];
  assert.match(pending, /ZZZ 12\/18$/);
  assert.doesNotMatch(pending, /DAL|JPM|After close/);
  const hubHtml = renderToStaticMarkup(await hub.default(en));
  assert.doesNotMatch(hubHtml, /earnings\/(DAL|SHOP)"/);
  assert.equal((await hub.generateMetadata(en)).robots.index, false);
  const extensionOnly = await sitemap();
  assert.ok(extensionOnly.some((x: any) => x.url.endsWith('/en/earnings/DAL')));
  assert.ok(!extensionOnly.some((x: any) => /^\/(en|ko|ja)\/earnings$/.test(new URL(x.url).pathname)));
  calendar = { ...calendar, pageRows: [] };
  reset();
  assert.equal(renderToStaticMarkup(await hub.default(en)), hubHtml);
  assert.equal(renderToStaticMarkup(await root.default(en)), rootHtml);

  // 하나라도 있으면 색인한다. 연도 또는 시각만 있어도 분기·추정치가 없으면 제외한다.
  for (const [fields, index] of [[{}, false], [{ quarter: 0 }, false], [{ quarter: 1 }, true],
      [{ epsEstimate: 0 }, true], [{ revenueEstimate: 0 }, true]] as const) {
    const thin = { ...row('DAL'), quarter: null, epsEstimate: null, revenueEstimate: null, ...fields };
    calendar = { ...normal, pageRows: [thin as any] };
    reset();
    const urls = (await sitemap()).filter((x: any) => x.url.endsWith('/earnings/DAL'));
    assert.equal(urls.length, index ? 3 : 0);
    for (const locale of ['ko', 'ja', 'en']) {
      assert.equal((await page.generateMetadata(props(locale, 'DAL'))).robots.index, index);
    }
  }
  calendar = { ...normal, rows: [], pageRows: [] };
  reset();
  assert.ok(!(await sitemap()).some((x: any) => x.url.includes('/earnings-week/')));
  assert.equal((await root.generateMetadata(en)).robots, undefined);
  calendar = normal;
  reset();
  // 기존 종목도 모두 예상값을 가진 경우의 화면과 사이트맵을 검사한다.
  for (const t of ep.EARNINGS_PAGE_TICKERS) pack.cells[t + '|' + date] = cell;
  calendar = {
    ...calendar, rows: [...ep.EARNINGS_PAGE_TICKERS.map((t: string) => row(t)), row('SPCX')],
    pageRows: extra.filter((t: string) => !universe.has(t)).map((t: string) => row(t)),
  };
  snapshots._resetEarningsPageMemo();
  await checkExistingPages();
  const all = await sitemap();
  assert.equal(all.filter((x: any) => x.url.includes('/earnings/') && !x.url.endsWith('/earnings/scorecard')).length, (162 + extra.length) * 3);
  const dated = all.filter((x: any) => ep.isDatePage(new URL(x.url).pathname.split('/earnings/')[1]));
  assert.equal(dated.length, extra.length * 3);
  assert.equal(new Set(dated.map((x: any) => x.url)).size, dated.length);
  assert.equal(new Set(all.map((x: any) => x.url)).size, all.length);
  assert.equal(all.filter((x: any) => x.url.endsWith('/earnings-week')).length, 3);
  assert.ok(!all.some((x: any) => x.url.includes('/earnings-week/')));
  const { resolveSitemap } = require('next/dist/build/webpack/loaders/metadata/resolve-route-data');
  const bytes = Buffer.byteLength(resolveSitemap(all));
  assert.ok(all.length < 50_000 && bytes < 50 * 1024 * 1024);
  console.log('sitemap', all.length, 'urls,', bytes, 'bytes,', dated.length, 'extension urls');
  await checkStoredMove();
  const unique = new Set<string>();
  for (const t of EARNINGS_INDEX_NAMES.keys()) {
    for (const locale of ['en', 'ja', 'ko']) {
      const meta = await page.generateMetadata(props(locale, t));
      if (ep.isDatePage(t)) assert.equal(meta.robots.index, true);
      assert.equal(meta.alternates.canonical, 'https://local.test/' + locale + '/earnings/' + t);
      assert.equal(meta.alternates.languages['x-default'], 'https://local.test/en/earnings/' + t);
      assert.ok(meta.title.includes(t));
      unique.add(meta.title);
    }
  }
  assert.equal(unique.size, 518 * 3);
  assert.ok(!queried.some(t => extra.includes(t)));
  const current = await root.generateMetadata({ params: Promise.resolve({ locale: 'en' }) });
  assert.equal(current.alternates.canonical, 'https://local.test/en/earnings-week');
  assert.match(current.title, /This Week/);
  await checkShopMove();
  assert.equal(writes, 0);
  assert.equal(intrinio, 0);
  assert.equal(calls, 0);
  console.log('calendar, card, pages, sitemap, SHOP, 162 x 3 existing pages and metadata passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { Date.now = original; });
