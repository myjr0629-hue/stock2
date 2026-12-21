// node -r ./scripts/offline-test-typescript.cjs tests/earningsScorecardPage.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EP_COPY, emptySnapshot, type EarningsPageSnapshot } from '../src/lib/seo/earningsPage';
import { buildScorecardPage } from '../src/lib/seo/earningsScorecardPage';
import { record } from './earningsScorecardFixture';

const now = Date.parse('2026-10-19T03:30:00Z'); // ET 일요일
const base = 'https://local.test';
const snapshot = (): EarningsPageSnapshot => ({
  ...emptySnapshot(now), calendarOk: true, recordsOk: true, packAt: now,
  records: {
    JPM: [record('JPM', 3, -3), record(), record('JPM', 3, 4, null, '2026-09-30')],
    MSFT: [record('MSFT', 3, 3.0001, null, '2026-10-15', 'amc')],
    AMD: [record('AMD', 3, 0)],
    AAPL: [{ ...record('AAPL'), actual: null }],
  },
  next: {
    AAPL: [{ ticker: 'AAPL', date: '2026-10-20', hour: 'bmo', dateStatus: 'confirmed' }],
    NVDA: [{ ticker: 'NVDA', date: '2026-10-22', hour: 'amc', dateStatus: 'est' }],
    MSFT: [{ ticker: 'MSFT', date: '2026-11-02', hour: '' }],
  },
  cells: {
    'AAPL|2026-10-20': { p: 6, eventMovePct: 4.7, e: '2026-10-23', f: '2026-10-23', s: '2026-10-16', b: 'eod', r: null },
    'NVDA|2026-10-22': { p: 7, e: '2026-10-23', f: '2026-10-23', s: '2026-10-16', b: 'eod', r: null },
    'MSFT|2026-11-02': { p: 8, e: '2026-11-06', f: '2026-11-06', s: '2026-10-16', b: 'eod', r: null },
  },
});

let data = snapshot(), appHref = '';
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => data });
stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
stub('../src/components/seo/EarningsAppBar', ({ href }: { href: string }) => { appHref = href; return null; });
const page = require('../src/app/[locale]/earnings/scorecard/page');
const sitemap = require('../src/app/sitemap').default;
const korean = require('../src/app/sitemap-ko.xml/route');
const props = (locale: string) => ({ params: Promise.resolve({ locale }) });
const html = async (locale: string) => renderToStaticMarkup(await page.default(props(locale)));

test('최근 발표월 전체만 집계 · 중복·미완료 제외, 0과 음의 경계 포함, 0.0001%p 초과는 밖', () => {
  const { grades, within } = buildScorecardPage(snapshot(), now);
  assert.equal(within, 2);
  assert.deepEqual(grades.map(r => [r.ticker, r.actualPct, r.beyond]), [
    ['MSFT', 3.0001, true], ['AMD', 0, false], ['JPM', -3, false],
  ]);
  assert.deepEqual(grades.map(r => [r.basis.baseDate, r.basis.reactDate]), [
    ['2026-10-15', '2026-10-16'], ['2026-10-12', '2026-10-13'], ['2026-10-12', '2026-10-13'],
  ]);
});

test('ET 월요일에 이번 주 제외 · 다음 주가 비면 그 뒤 첫 주만, 기록 읽기 실패 때 부분 집계 금지', () => {
  const d = snapshot();
  d.recordsOk = false;
  const result = buildScorecardPage(d, now + 3600_000);
  assert.deepEqual(result.grades, []);
  assert.deepEqual(result.week, ['2026-11-02', '2026-11-08']);
  assert.deepEqual(result.preview.map(r => r.ticker), ['MSFT']);
  assert.ok(result.indexable);
  d.calendarOk = false;
  assert.equal(buildScorecardPage(d, now).indexable, false);
});

test('3개 언어 서버 HTML · 요약·표·시차·미리보기 산식·앱 링크·canonical·hreflang·두 사이트맵', async t => {
  t.mock.method(Date, 'now', () => now);
  data = snapshot();
  const url = (l: string) => `${base}/${l}/earnings/scorecard`;
  const languages = { en: url('en'), ja: url('ja'), ko: url('ko'), 'x-default': url('en') };
  const entries = (await sitemap()).filter((e: any) => e.url.endsWith('/earnings/scorecard'));
  assert.deepEqual(entries.map((e: any) => e.url).sort(), [url('en'), url('ja'), url('ko')]);
  const xml = await (await korean.GET()).text();
  assert.ok(xml.includes(`<loc>${url('ko')}</loc>`));
  assert.equal(xml.match(/earnings\/scorecard<\/loc>/g)?.length, 1);
  for (const l of ['en', 'ja', 'ko'] as const) {
    const meta = await page.generateMetadata(props(l));
    assert.ok(meta.title && meta.description && meta.robots.index);
    assert.equal(meta.alternates.canonical, url(l));
    assert.deepEqual(meta.alternates.languages, languages);
    assert.deepEqual(entries.find((e: any) => e.url === url(l)).alternates.languages, languages);
    const h = await html(l);
    assert.equal(appHref, `/app?from=scorecard_${l}&l=${l}`);
    assert.match(h, { en: /October 2026 · 2 of 3/, ja: /2026年10月.*3件のうち2件/, ko: /2026년 10월 실적 채점 3건 중 2건/ }[l]);
    assert.ok(h.includes(`href="/${l}/earnings/JPM"`) && h.includes(EP_COPY[l].disc));
    assert.match(h, /\+3\.0001%.*data-range="outside"/);
    assert.match(h, /−3\.0%.*data-range="within"/);
    assert.equal(h.match(/<th scope="col">/g)?.length, l === 'en' ? 13 : 14);
    assert.equal(h.match(/<td data-label=/g)?.length, l === 'en' ? 33 : 35);
    assert.match(h, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(h, /2026-10-19 – 2026-10-25/);
    assert.match(h, /±4\.7%.*±7\.0%/);
    assert.ok(h.includes(EP_COPY[l].moveMethod['event-split']));
    assert.doesNotMatch(h, /±6\.0%|±8\.0%/);
    if (l === 'en') assert.match(h, /Announced.*Estimated/);
    else assert.match(h, l === 'ja' ? /企業告知済み.*22:30以前.*予定（告知前）/ : /확정.*22:30 이전.*예정/);
  }
});

test('빈 저장본과 읽기 실패 구분 · 거짓 0건, 빈 표, 빈 페이지 색인 없음', async t => {
  t.mock.method(Date, 'now', () => now);
  data = { ...emptySnapshot(now), recordsOk: true, calendarOk: true, packAt: now };
  const h = await html('en');
  assert.ok(h.includes(EP_COPY.en.histNone) && h.includes(EP_COPY.en.moveUnavailable));
  assert.doesNotMatch(h, /<table|0 of 0/);
  assert.equal((await page.generateMetadata(props('en'))).robots.index, false);
  assert.ok(!(await sitemap()).some((e: any) => e.url.endsWith('/earnings/scorecard')));
  data = emptySnapshot(now);
  const down = await html('ko');
  assert.ok(down.includes(EP_COPY.ko.histUnknown) && down.includes(EP_COPY.ko.nextUnknown));
});
