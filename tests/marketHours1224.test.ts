/** 휴장일·오늘 장 시간 공개 화면 — 오프라인. 화면 저장: MH_HTML_DIR=/path */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { EARLY_CLOSE_DATES, US_MARKET_HOLIDAYS } from '../src/lib/marketCalendar';
import { answerText, dstDays, hoursRow, marketNow, nameText, specialDays } from '../src/lib/seo/marketHours';

const mark = require.resolve('../src/lib/marketing/pageViewMark');
const seen: string[] = [];
require.cache[mark] = { id: mark, filename: mark, loaded: true, exports: { markPageView: async (g: string, l: string) => { seen.push(g + '/' + l); } } } as any;
const page = require('../src/app/[locale]/market-hours/page') as typeof import('../src/app/[locale]/market-hours/page');
const at = (iso: string) => Date.parse(iso);

test('뉴욕증권거래소 공식 표와 같은 날·같은 이름', () => {
  const nyse2027: [string, string][] = [['2027-01-01', "New Year's Day"], ['2027-01-18', 'Martin Luther King Jr. Day'], ['2027-02-15', "Presidents' Day"], ['2027-03-26', 'Good Friday'],
    ['2027-05-31', 'Memorial Day'], ['2027-06-18', 'Juneteenth'], ['2027-07-05', 'Independence Day'], ['2027-09-06', 'Labor Day'], ['2027-11-25', 'Thanksgiving'], ['2027-12-24', 'Christmas']];
  assert.deepEqual(specialDays('2027-01-01').filter(d => !d.early).map(d => [d.date, nameText(d.name, 'en')]), nyse2027);
  assert.deepEqual(specialDays('2026-12-24').slice(0, 3).map(d => [d.date, d.early, d.name]), [['2026-12-24', true, 'christmasEve'], ['2026-12-25', false, 'christmas'], ['2027-01-01', false, 'newYear']]);
  assert.equal(specialDays('2026-01-01').length, US_MARKET_HOLIDAYS.size + EARLY_CLOSE_DATES.size);
  assert.deepEqual(dstDays(2027), { start: '2027-03-14', end: '2027-11-07' });
  assert.deepEqual(dstDays(2026), { start: '2026-03-08', end: '2026-11-01' });
});

test('12/24 조기 폐장 — 열기 전·장중·마감 직후·연휴', () => {
  const before = marketNow(at('2026-12-24T11:00:00Z'));
  assert.deepEqual([before.phase, before.session.date, before.session.early, before.holidays.map(h => h.date)], ['pre', '2026-12-24', true, ['2026-12-25']]);
  assert.match(answerText(before, 'ko').body, /12월 24일.*23:30 ~ 12월 25일.*03:00/);
  assert.match(answerText(before, 'ko').why[0], /12월 25일.*크리스마스 휴장/);
  assert.match(answerText(before, 'en').body, /Dec 24, 9:30 AM – 1:00 PM ET/);
  assert.match(answerText(before, 'ja').body, /12月24日.*23:30 ~ 12月25日.*03:00/);
  assert.equal(marketNow(at('2026-12-24T14:30:00Z')).phase, 'open');
  assert.match(answerText(marketNow(at('2026-12-24T17:59:00Z')), 'en').body, /1:00 PM ET today, an early close/);
  for (const iso of ['2026-12-24T18:00:00Z', '2026-12-25T15:00:00Z', '2026-12-27T15:00:00Z']) {
    const m = marketNow(at(iso)); assert.deepEqual([m.phase, m.session.date, m.session.early], ['closed', '2026-12-28', false], iso);
  }
  assert.match(answerText(marketNow(at('2026-12-25T15:00:00Z')), 'ko').body, /12월 28일.*23:30 ~ 12월 29일.*06:00/);
  // 지난 휴장은 이유로 남지 않는다
  assert.equal(marketNow(at('2026-12-27T15:00:00Z')).holidays.length, 0);
});

test('연말연시·서머타임 전후', () => {
  const eve = marketNow(at('2026-12-31T16:00:00Z'));
  assert.deepEqual([eve.phase, eve.session.early, eve.holidays.map(h => h.name)], ['open', false, ['newYear']]);
  assert.equal(marketNow(at('2027-01-01T16:00:00Z')).session.date, '2027-01-04');
  assert.deepEqual([hoursRow('2027-01-04', 'ko').reg, hoursRow('2027-06-01', 'ko').reg], ['23:30–06:00', '22:30–05:00']);
  assert.deepEqual([hoursRow('2027-01-04', 'ja').pre, hoursRow('2027-06-01', 'ja').post], ['18:00–23:30', '05:00–09:00']);
  assert.equal(hoursRow('2027-01-04', 'en').reg, hoursRow('2027-06-01', 'en').reg);
});

test('세 언어 화면·색인·앱 버튼·1월 2일부터 연말 질문 내림', async () => {
  const orig = Date.now;
  try {
    for (const l of ['ko', 'en', 'ja']) {
      Date.now = () => at('2026-12-24T11:00:00Z');
      const props = { params: Promise.resolve({ locale: l }) };
      const html = renderToStaticMarkup(await page.default(props)), meta: any = await page.generateMetadata(props);
      assert.equal(html.match(/app\?from=seo_hours/g)?.length, 1);
      assert.match(meta.title, /2026.*2027/); assert.equal(meta.robots, undefined);
      assert.ok(meta.alternates.canonical.endsWith(`/${l}/market-hours`));
      assert.equal(Object.keys(meta.alternates.languages).length, 4);
      if (l !== 'ja') assert.ok(!/[ぁ-ゟ゠-ヿ]/.test(html));
      if (l !== 'ko') assert.ok(!/[가-힣]/.test(html.replace(/<style>.*?<\/style>/s, '')));
      if (process.env.MH_HTML_DIR) writeFileSync(`${process.env.MH_HTML_DIR}/mh-${l}.html`, `<!doctype html><html lang="${l}"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${html}`);
      Date.now = () => at('2027-01-04T11:00:00Z');
      const later = renderToStaticMarkup(await page.default({ params: Promise.resolve({ locale: l }) }));
      assert.ok(!/2026/.test(later.replace(/<style>.*?<\/style>/s, '')), l);
    }
    assert.ok(seen.includes('market_hours/ko'));
  } finally { Date.now = orig; }
});
