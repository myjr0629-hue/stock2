/** 1월 실적 시즌 검색 — 오프라인(저장소는 모의, HTTP·쓰기 0). 화면 저장: SEO_HTML_DIR=/path */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

const stub = (path: string, exports: unknown) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
};
const now = Date.parse('2026-12-24T03:00:00Z');
Date.now = () => now;
globalThis.fetch = (async () => { throw Error('unexpected HTTP'); }) as any;
const row = (ticker: string, date: string, hour = '', epsEstimate: number | null = 2.07, revenueEstimate: number | null = 23847440000) =>
  ({ ticker, date, hour, epsEstimate, revenueEstimate, quarter: null, year: null });
const rows = [
  row('JPM', '2027-01-14', 'bmo'),  // 회사 공지 일정(장전)
  row('META', '2027-01-27', 'amc'),   // 시간대는 공급사 값 — 회사 공지 전
  row('MSFT', '2027-01-27'), row('AMD', '2027-02-02'), row('NVDA', '2027-02-24'),
  row('ORCL', '2027-03-11'), row('VKTX', '2027-02-10', '', -1.37, null), row('AEP', '2027-02-25', '', null, null),
];
const pack = { v: 1, at: now, day: '2026-12-23', cells: Object.fromEntries(rows.slice(0, 5).map(r =>
  [`${r.ticker}|${r.date}`, { p: 6.6, e: '2027-03-19', b: 'eod', s: '2026-12-23', r: null, f: '2027-03-19', method: 'weekly' }])) };
let calendar = { ok: true, generatedAt: new Date(now).toISOString(), rows };
stub('../src/services/redisClient', {
  getFromCache: async (k: string) => k === 'market:earnings-calendar:v4' ? calendar : k === 'earnings:implied:v1' ? pack : null,
  mgetFromCache: async (ks: string[]) => ks.map(() => null),
  mgetFromCacheStrict: async (ks: string[]) => ks.map(() => null),
  setInCache: async () => { throw Error('unexpected write'); },
});
stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });

const EP = require('../src/lib/seo/earningsPage');
const hub = require('../src/app/[locale]/earnings/page');
const svc = require('../src/services/earningsPageService');
const at = (locale: string, symbol = '') => ({ params: Promise.resolve({ locale, symbol }), searchParams: Promise.resolve({}) });
const save = (name: string, l: string, h: string) => process.env.SEO_HTML_DIR && writeFileSync(`${process.env.SEO_HTML_DIR}/${name}-${l}.html`,
  `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}</style></head><body>${h}</body></html>`);
let checks = 0;
const test = async (name: string, run: () => unknown) => { await run(); checks++; console.log('✓ ' + name); };

(async () => {
  await test('일본어 허브 제목 — 자료의 앞 두 달·決算カレンダー·日本時間, 한국어·영어도 달과 일정·calendar', async () => {
    const m = await hub.generateMetadata(at('ja'));
    assert.equal(m.title, '米国株 決算カレンダー 2027年1月・2月 — 発表日・日本時間・予想変動幅 | SIGNUM HQ');
    assert.equal(m.openGraph.title, m.title);
    assert.equal((await hub.generateMetadata(at('ko'))).title, '미국 주식 실적 발표 일정 2027년 1월·2월 — 발표일·예상 변동폭 | SIGNUM HQ');
    assert.equal((await hub.generateMetadata(at('en'))).title, 'US Earnings Calendar January & February 2027: Dates & Expected Moves | SIGNUM HQ');
    assert.equal(EP.hubMonths(['2026-12-30', '2027-01-14', '2027-02-02'], 'en'), 'December 2026 & January 2027');
    assert.equal(EP.hubMonths(['2026-12-30', '2027-01-14'], 'ko'), '2026년 12월·2027년 1월');
    assert.equal(EP.hubMonths(['2027-03-11'], 'en'), 'March 2027');
    assert.equal(EP.monthsJa(['2026-12-30', '2027-01-14', '2027-02-02']), '2026年12月・2027年1月');
    assert.equal(EP.monthsJa(['2027-03-11']), '2027年3月');
  });
  await test('일본어 허브 목록 — 회사가 시간대까지 공지한 종목만 日本時間, 나머지는 (予定)', async () => {
    const h = renderToStaticMarkup(await hub.default(at('ja')));
    const line = (t: string) => h.match(new RegExp(`<b>${t}</b><span class="n">(.*?)</span>`))![1];
    assert.match(line('JPM'), /米国1\/14 · 日本時間 1月14日\(木\) 23:30以前$/);
    assert.match(line('META'), /米国1\/27\(予定\)$/);
    assert.match(line('MSFT'), /米国1\/27\(予定\)$/);
    assert.ok(h.includes('"name":"米国株 決算カレンダー 2027年1月・2月'));
    save('hub', 'ja', h);
    const en = renderToStaticMarkup(await hub.default(at('en')));
    assert.ok(/<b>META<\/b><span class="n">[^<]*\(META\) · Jan 27<\/span>/.test(en));
    save('hub', 'en', en);
  });
  await test('시간대가 공지된 종목이 없으면 제목에 日本時間을 쓰지 않고, 일정을 못 읽으면 예전 제목', async () => {
    const saved = calendar, jpm = pack.cells['JPM|2027-01-14'];
    delete pack.cells['JPM|2027-01-14']; svc._resetEarningsPageMemo();
    assert.equal((await hub.generateMetadata(at('ja'))).title, '米国株 決算カレンダー 2027年1月・2月 — 発表日・予想変動幅 | SIGNUM HQ');
    pack.cells['JPM|2027-01-14'] = jpm;
    calendar = { ...calendar, rows: [] }; svc._resetEarningsPageMemo();
    for (const l of ['ja', 'ko', 'en']) assert.equal((await hub.generateMetadata(at(l))).title, EP.EP_COPY[l].hubTitle);
    calendar = saved; svc._resetEarningsPageMemo();
  });
  await test('핵심 종목 — 다음 발표일과 EPS·매출 추정이 본문에 있을 때만 색인하고, 날짜뿐이면 닫아 둔다', async () => {
    const page = require('../src/app/[locale]/earnings/[symbol]/page');
    for (const [l, sales, est] of [['ko', '매출', '(예정)'], ['en', 'Rev', ' (est.)'], ['ja', '売上', '(予定)']]) {
      const h = renderToStaticMarkup(await page.default(at(l, 'ORCL')));
      assert.equal((await page.generateMetadata(at(l, 'ORCL'))).robots.index, true, l);
      assert.ok(h.includes(`<p class="ep-sub">EPS $2.07 · ${sales} $23.8B${est}</p>`), h.match(/EPS[^<]*/)?.[0]);
      save('ORCL', l, h);
      for (const t of ['VKTX', 'AEP', 'AMAT']) assert.equal((await page.generateMetadata(at(l, t))).robots.index, false, t); // 매출 추정 없음·추정 없음·일정 없음
      // 예상 변동폭이 있는 기존 종목은 화면이 그대로다
      const msft = renderToStaticMarkup(await page.default(at(l, 'MSFT')));
      assert.ok(msft.includes('±6.6%') && !msft.includes('EPS $'));
    }
    const { buildSitemap } = require('../src/lib/seo/sitemap');
    const urls = (await buildSitemap()).map((e: any) => new URL(e.url).pathname);
    for (const l of ['ko', 'en', 'ja']) {
      assert.ok(urls.includes(`/${l}/earnings/ORCL`));
      for (const t of ['VKTX', 'AEP', 'AMAT']) assert.ok(!urls.includes(`/${l}/earnings/${t}`));
    }
  });
  await test('ORCL 12/14·MU 12/17 — 회사 자료로 확인한 장 마감 후', () => {
    const past = EP.pastConfirmedEntries(now);
    for (const [ticker, date] of [['ORCL', '2026-12-14'], ['MU', '2026-12-17']])
      assert.ok(past.some((r: any) => r.ticker === ticker && r.date === date && r.hour === 'amc'));
  });
  await test('큰 이미지 미리보기 — 색인하는 일곱 페이지에만, noindex 는 그대로', async () => {
    const { whyMetadata } = require('../src/lib/seo/whyPage');
    const { INDEX_ROBOTS } = require('../src/lib/seo/robots');
    assert.equal(INDEX_ROBOTS.googleBot['max-image-preview'], 'large');
    const detail = require('../src/app/[locale]/earnings/[symbol]/page');
    const pages = ['receipts/earnings', 'tools/read-check', 'tools/earnings-scenario', 'earnings/scorecard'].map(p => require('../src/app/[locale]/' + p + '/page'));
    for (const l of ['ko', 'en', 'ja']) {
      for (const p of [hub, ...pages]) assert.deepEqual((await p.generateMetadata(at(l))).robots, INDEX_ROBOTS);
      assert.deepEqual((await detail.generateMetadata(at(l, 'MSFT'))).robots, INDEX_ROBOTS);
      assert.deepEqual((await detail.generateMetadata(at(l, 'VKTX'))).robots, { index: false, follow: true });
      const h = { title: 't', description: 'd' };
      assert.deepEqual(whyMetadata(l, h, true, 'NVDA').robots, INDEX_ROBOTS);
      assert.deepEqual(whyMetadata(l, h, false, 'NVDA').robots, { index: false, follow: true });
    }
  });
  console.log(`${checks} checks passed`);
})().catch(e => { console.error(e); process.exitCode = 1; });
