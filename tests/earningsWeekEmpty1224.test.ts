/**
 * 발표가 없는 주의 실적 주간 페이지 — 0종목인 주(연말·시즌 사이)에 «불러오는 중»과 빈 표 대신 다가오는 발표를 보여 준다 (2026-12-24)
 */
import assert from 'node:assert/strict';
import Module from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';

const NOW = Date.parse('2026-12-24T06:00:00Z');
Date.now = () => NOW;
const cal = (ticker: string, date: string, hour: string, dateStatus: string) => ({ ticker, date, hour, dateStatus, epsEstimate: 1, revenueEstimate: 1 });
const cell = (date: string, pct: number) => ({ p: pct, e: date.slice(0, 8) + '29', f: date.slice(0, 8) + '29', b: 'eod', s: '2026-12-23', r: null, method: 'weekly' });
let weekRows: any[] = [];
let snap: any;
const service = (id: string) => id.replace(/^@\//, '');
const real = (Module as any)._load;
(Module as any)._load = function (id: string, ...rest: any[]) {
  if (service(id) === 'services/earningsWeekService') return { getEarningsWeek: async () => ({ range: { start: '2026-12-21', end: '2026-12-25', rolled: false }, rows: weekRows, pending: [], generatedAt: NOW, listVerifiedAt: '2026-12-23' }) };
  if (service(id) === 'services/earningsPageService') return { readEarningsPageSnapshot: async () => { if (snap instanceof Error) throw snap; return snap; } };
  if (service(id) === 'lib/marketing/pageViewMark') return { markPageView: async () => {} };
  return real.call(this, id, ...rest);
};
const EP = require('../src/lib/seo/earningsPage') as typeof import('../src/lib/seo/earningsPage');
const EW = require('../src/lib/earningsWeek') as typeof import('../src/lib/earningsWeek');
const page = require('../src/app/[locale]/earnings-week/page');

const views = (list: Array<[string, string, string, number]>) => {
  const base = EP.emptySnapshot(NOW) as any;
  const next: any = {}, cells: any = {};
  for (const [t, d, h, pct] of list) { next[t] = [cal(t, d, h, 'estimated')]; cells[`${t}|${d}`] = cell(d, pct); }
  return { ...base, calendarOk: true, packAt: NOW, packDay: '2026-12-23', next, cells };
};
const html = async (locale: string) => renderToStaticMarkup(await page.default({ params: Promise.resolve({ locale }) }));

(async () => {
  snap = views([['AAPL', '2027-01-28', 'amc', 4], ['JPM', '2027-01-14', 'bmo', 5.8], ['C', '2027-01-14', 'bmo', 7]]);
  assert.deepEqual(EP.upcomingViews(snap, NOW).map((v) => v.ticker), ['C', 'JPM', 'AAPL'], '날짜순, 같은 날은 변동폭 큰 순');
  for (const l of ['ko', 'ja', 'en'] as const) {
    const h = await html(l);
    assert.deepEqual([...h.matchAll(/data-next-ticker="([A-Z]+)"/g)].map((m) => m[1]), ['C', 'JPM', 'AAPL']);
    assert.ok(h.includes(`href="/${l}/earnings/JPM"`) && h.includes('±5.8%') && h.includes(EP.EP_COPY[l].hubUpcomingT));
    assert.ok(h.includes(EW.COPY[l].empty), '이 주에 발표가 없다는 사실은 그대로 적는다');
    assert.ok(!h.includes(EW.COPY[l].topNone) && !h.includes(EW.COPY[l].asOfUnknown), '없는 자료를 «불러오는 중»이라고 하지 않는다');
    assert.ok(h.includes(EP.EP_COPY[l].estTag.trim()), '회사가 공지하지 않은 날짜는 예정 표시');
    const ld = JSON.parse(h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    assert.equal(ld.mainEntity.numberOfItems, 3);
    assert.match(ld.mainEntity.itemListElement[0].url, new RegExp(`/${l}/earnings/C$`));
  }
  // 구독 캘린더 — 같은 목록, 예정 표시, 앱 링크. 저장본이 비거나 읽기 실패면 503(빈 달력 금지)
  const { GET } = require('../src/app/feeds/earnings/[file]/route');
  const ics = async (f: string) => { const x = await GET(new Request('https://x'), { params: Promise.resolve({ file: f }) }); return { status: x.status, text: (await x.text()).replace(/\r\n /g, '') }; };
  for (const l of ['ko', 'ja', 'en'] as const) {
    const h = await html(l);
    assert.equal(h.split(`webcal://www.signumhq.com/feeds/earnings/${l}.ics`).length - 1, 1);
    const x = await ics(`${l}.ics`);
    if (process.env.MH_HTML_DIR) { require('node:fs').writeFileSync(`${process.env.MH_HTML_DIR}/mh-${l}.html`, h); if (l === 'ko') console.log(x.text.slice(0, 900)); }
    assert.equal(x.status, 200); assert.equal(x.text.match(/BEGIN:VEVENT/g)?.length, 3); assert.equal(x.text.match(/app\?from=cal_earn/g)?.length, 3);
    assert.ok(x.text.includes('UID:earnings-JPM-2027-01-14@') && x.text.includes('DTSTART;VALUE=DATE:20270114') && x.text.includes('±5.8%') && x.text.includes(EP.EP_COPY[l].estTag.trim()));
  }
  assert.equal((await ics('fr.ics')).status, 404);
  const good = snap;
  for (const bad of [{ ...good, calendarOk: false }, { ...good, packAt: null }, new Error('x')]) { snap = bad; assert.equal((await ics('ko.ics')).status, 503); }
  snap = new Error('redis down');
  const down = await html('ko');
  assert.ok(down.includes(EW.COPY.ko.empty) && !down.includes('data-next-ticker') && !down.includes(EW.COPY.ko.topNone), '저장본을 못 읽어도 페이지는 열린다');
  assert.equal(JSON.parse(down.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]).mainEntity, undefined);
  console.log('발표 없는 주 — 다가오는 발표 목록·빈 문구·읽기 실패 통과');
})().catch((e) => { console.error(e); process.exit(1); });
