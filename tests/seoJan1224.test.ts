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
  row('MS', '2027-01-14', 'bmo'),   // 시간대는 공급사 값 — 회사 공지 전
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
  await test('일본어 허브 제목 — 자료의 앞 두 달·決算カレンダー·日本時間, 한국어·영어는 그대로', async () => {
    const m = await hub.generateMetadata(at('ja'));
    assert.equal(m.title, '米国株 決算カレンダー 2027年1月・2月 — 発表日・日本時間・予想変動幅 | SIGNUM HQ');
    assert.equal(m.openGraph.title, m.title);
    for (const l of ['ko', 'en']) assert.equal((await hub.generateMetadata(at(l))).title, EP.EP_COPY[l].hubTitle);
    assert.equal(EP.monthsJa(['2026-12-30', '2027-01-14', '2027-02-02']), '2026年12月・2027年1月');
    assert.equal(EP.monthsJa(['2027-03-11']), '2027年3月');
  });
  await test('일본어 허브 목록 — 회사가 시간대까지 공지한 종목만 日本時間, 나머지는 (予定)', async () => {
    const h = renderToStaticMarkup(await hub.default(at('ja')));
    const line = (t: string) => h.match(new RegExp(`<b>${t}</b><span class="n">(.*?)</span>`))![1];
    assert.match(line('JPM'), /米国1\/14 · 日本時間 1月14日\(木\) 23:30以前$/);
    assert.match(line('MS'), /米国1\/14\(予定\)$/);
    assert.match(line('MSFT'), /米国1\/27\(予定\)$/);
    assert.ok(h.includes('"name":"米国株 決算カレンダー 2027年1月・2月'));
    save('hub', 'ja', h);
    const en = renderToStaticMarkup(await hub.default(at('en')));
    assert.ok(en.includes('<b>MS</b><span class="n">Morgan Stanley (MS) · Jan 14</span>'));
    save('hub', 'en', en);
  });
  await test('시간대가 공지된 종목이 없으면 제목에 日本時間을 쓰지 않고, 일정을 못 읽으면 예전 제목', async () => {
    const saved = calendar, jpm = pack.cells['JPM|2027-01-14'];
    delete pack.cells['JPM|2027-01-14']; svc._resetEarningsPageMemo();
    assert.equal((await hub.generateMetadata(at('ja'))).title, '米国株 決算カレンダー 2027年1月・2月 — 発表日・予想変動幅 | SIGNUM HQ');
    pack.cells['JPM|2027-01-14'] = jpm;
    calendar = { ...calendar, rows: [] }; svc._resetEarningsPageMemo();
    assert.equal((await hub.generateMetadata(at('ja'))).title, EP.EP_COPY.ja.hubTitle);
    calendar = saved; svc._resetEarningsPageMemo();
  });
  console.log(`${checks} checks passed`);
})().catch(e => { console.error(e); process.exitCode = 1; });
