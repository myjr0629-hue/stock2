/** 산타랠리 공개 화면 — 오프라인. 화면 저장: MH_HTML_DIR=/path */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { SANTA_FIRST_YEAR, SANTA_NEXT_YEAR, SANTA_RETURNS, santaLink, santaScore, santaSeason, santaStats, signed, YEAR_EDGE, EARLY_YEAR, fifthTradingDay } from '../src/lib/seo/santaRally';

const stub = (path: string, exports: unknown) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports } as any; };
let hist: { dates: string[]; closes: number[] } | null = null;
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
stub('../src/services/intrinioClient', { getCloseHistory: async () => hist });
const page = require('../src/app/[locale]/santa-rally/page') as typeof import('../src/app/[locale]/santa-rally/page');
const at = (iso: string) => Date.parse(iso);
const DAYS = ['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04', '2027-01-05'];

test('기간 — 휴장·주말을 뺀 7거래일, 1월에는 지난 12월 시즌', () => {
  for (const iso of ['2026-12-24T12:00:00Z', '2027-01-20T12:00:00Z', '2026-06-01T12:00:00Z']) assert.deepEqual(santaSeason(at(iso)), { year: 2026, base: '2026-12-23', days: DAYS }, iso);
  assert.equal(santaSeason(at('2027-02-01T12:00:00Z')).year, 2027);
});

test('다른 화면의 연결은 철에만 · 공유 그림 세 장', () => {
  for (const [iso, on] of [['2026-12-24', true], ['2027-01-05', true], ['2027-01-11', false], ['2027-06-01', false], ['2026-12-09', false]] as const) assert.equal(!!santaLink('ko', at(iso + 'T17:00:00Z')), on, iso);
  for (const l of ['ko', 'en', 'ja']) assert.ok(existsSync(`public/og-santa-${l}.png`), l);
});

test('과거 기록 — 76번 중 58번, 평균 +1.25%, 최근 3번 하락', () => {
  const s = santaStats();
  assert.deepEqual([s.n, s.up, s.streak, signed(s.avg)], [76, 58, 3, '+1.25%']);
  assert.equal(SANTA_RETURNS[2008 - SANTA_FIRST_YEAR], 7.45); assert.equal(SANTA_RETURNS[2006 - SANTA_FIRST_YEAR], 0.003);
  assert.equal(SANTA_NEXT_YEAR.afterDown.n + SANTA_NEXT_YEAR.afterUp.n, 75);
});

test('올해 성적 — 확정 종가만, 없으면 숫자를 만들지 않는다', () => {
  const s = santaSeason(at('2026-12-24T12:00:00Z')), now = at('2026-12-24T12:00:00Z');
  const h = (n: number) => ({ dates: ['2026-12-22', s.base, ...DAYS.slice(0, n)], closes: [90, 100, ...DAYS.slice(0, n).map((_, i) => 101 + i)] });
  assert.deepEqual(santaScore(s, h(0), now), { state: 'before' });
  assert.deepEqual(santaScore(s, null, at('2026-12-28T22:00:00Z')), { state: 'pending' });
  const one = santaScore(s, h(1), at('2026-12-26T12:00:00Z')) as any, all = santaScore(s, h(7), at('2027-01-06T12:00:00Z')) as any;
  assert.deepEqual([one.state, one.count, one.pct.toFixed(2)], ['running', 1, '1.00']);
  assert.deepEqual([all.state, all.date, all.pct.toFixed(2)], ['done', '2027-01-05', '7.00']);
  assert.equal(santaScore(s, { dates: DAYS, closes: DAYS.map(() => 100) }, at('2027-01-06T12:00:00Z')).state, 'pending');   // 기준일 종가 없음
  assert.equal(santaScore(s, { dates: [s.base, DAYS[0]], closes: [100] }, now).state, 'before');                              // 길이 다른 자료
});

test('세 언어 화면 — 시작 전·진행·종료', async () => {
  const orig = Date.now;
  try {
    for (const l of ['ko', 'en', 'ja']) {
      const props = { params: Promise.resolve({ locale: l }) };
      Date.now = () => at('2026-12-24T12:00:00Z'); hist = null;
      const html = renderToStaticMarkup(await page.default(props)), meta: any = await page.generateMetadata(props);
      assert.match(html, /data-state="before"/); assert.equal(html.match(/app\?from=seo_santa/g)?.length, 1); assert.equal(html.match(/<rect/g)?.length, 76);
      const [last, first] = { ko: ['12월 31일', '1월 4일'], en: ['Dec 31', 'Jan 4'], ja: ['12月31日', '1月4日'] }[l]!;
      assert.ok(html.includes(last) && html.includes(first) && !html.includes('undefined'), l);
      assert.equal(YEAR_EDGE.last.early.up + YEAR_EDGE.last.late.up, YEAR_EDGE.last.up); assert.equal(YEAR_EDGE.last.early.n + YEAR_EDGE.last.late.n, YEAR_EDGE.last.n);
      assert.match(meta.title, /2026/); assert.ok(!/%/.test(meta.title)); assert.equal(meta.robots, undefined); assert.equal(Object.keys(meta.alternates.languages).length, 4);
      if (l !== 'ja') assert.ok(!/[ぁ-ゟ゠-ヿ]/.test(html));
      if (l !== 'ko') assert.ok(!/[가-힣]/.test(html));
      if (process.env.MH_HTML_DIR) writeFileSync(`${process.env.MH_HTML_DIR}/mh-${l}.html`, `<!doctype html><html lang="${l}"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${html}`);
      Date.now = () => at('2026-12-29T23:00:00Z'); hist = { dates: ['2026-12-23', ...DAYS.slice(0, 3)], closes: [734.44, 735, 738, 730] };
      assert.match(renderToStaticMarkup(await page.default(props)), /data-state="running".*−0\.60%/s);
      const run: any = await page.generateMetadata(props), day = l === 'en' ? 'Dec 29' : '12/29';   // 성적이 나오면 검색 제목·설명에 기준일과 함께
      assert.ok([run.title, run.description].every((x: string) => x.includes('−0.60%') && x.includes(day)) && run.title.includes('2026'), run.title);
      assert.equal(run.openGraph.title, run.title); if (process.env.MH_HTML_DIR) console.log(run.title, '|', run.description);
      Date.now = () => at('2027-01-06T12:00:00Z'); hist = { dates: ['2026-12-23', ...DAYS], closes: [100, 1, 1, 1, 1, 1, 1, 102] };
      const done = renderToStaticMarkup(await page.default(props));
      const end: any = await page.generateMetadata(props); assert.ok(end.title.includes('+2.00%') && !end.title.includes('1/5'), end.title);
      if (l === 'ja') assert.ok(done.includes('米国株は年末年始に上がりやすい？') && done.includes('2023〜2025年に始まった3回') && end.title.includes('年末年始の米国株'));
      assert.match(done, /data-state="done".*\+2\.00%/s); assert.ok(!/최근 3번은|The last 3|直近3回は/.test(done));
    }
  } finally { Date.now = orig; }
});

test('다섯 번째 거래일은 휴장을 건너뛰고, 첫 5거래일·1월 표본은 1951~2025년 75번이다', () => {
  assert.equal(fifthTradingDay(santaSeason(Date.parse('2026-12-26T12:00:00Z'))), '2027-01-08');
  for (const g of [EARLY_YEAR.five, EARLY_YEAR.jan]) {
    assert.equal(g.up.n + g.down.n, 75);
    assert.ok(g.up.rose <= g.up.n && g.down.rose <= g.down.n);
  }
});
