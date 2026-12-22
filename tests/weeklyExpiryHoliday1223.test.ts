// 금요일이 휴장인 주(12/25·1/1)에 기준 만기가 두 주 뒤로 건너뛰던 문제 — 전 종목 맥스페인·콜월·예상폭이 1월 만기로 계산됐다
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickWeeklyOptionExpiry as pick, rebaseOptionProbe } from '../src/lib/marketCalendar';
const at = (day: string, hhmm = '12:00') => Date.parse(day + 'T' + hhmm + ':00-05:00');
const weekly = ['2026-12-24', '2026-12-31', '2027-01-08', '2027-01-15'];
const daily = ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-30', '2026-12-31', '2027-01-04', '2027-01-06', '2027-01-15'];

test('휴장 금요일이면 목요일 만기, 마감·조기 폐장 뒤 다음 주로', () => {
  for (const list of [weekly, daily]) {
    assert.equal(pick(list, at('2026-12-22')), '2026-12-24');
    assert.equal(pick(list, at('2026-12-24', '12:59')), '2026-12-24');
    assert.equal(pick(list, at('2026-12-24', '13:01')), '2026-12-31');   // 조기 폐장 13:00
    assert.equal(pick(list, at('2026-12-27')), '2026-12-31');
  }
  assert.equal(pick(weekly, at('2027-01-02')), '2027-01-08');
  assert.equal(pick(['2026-12-18', '2026-12-24'], at('2026-12-15')), '2026-12-18');   // 평소 주
  assert.equal(pick(['2026-12-18', '2026-12-24'], at('2026-12-18', '16:01')), '2026-12-24');
});

test('월물만 있는 종목·빈 목록·지난 만기', () => {
  assert.equal(pick(['2027-01-15', '2027-02-19'], at('2026-12-22')), '2027-01-15');
  assert.equal(pick(['2026-12-23', '2026-12-28', '2027-01-15'], at('2026-12-22')), '2027-01-15');   // 주간이 빠졌으면 그 뒤 금요일
  assert.equal(pick(['2026-12-23'], at('2026-12-22')), '2026-12-23');
  for (const none of [[], null, ['2026-12-18'], ['x']]) assert.equal(pick(none, at('2026-12-22')), '');
});

test('수집기 원본은 같은 자료 안에서 기준 만기로 맞추고, 그 만기 계약이 없으면 그대로', () => {
  const c = (e: string, k: number) => ({ details: { expiration_date: e, strike_price: k } });
  const probe = { weeklyExpiry: '2027-01-08', expirations: weekly, chainDate: '2026-12-21', chainDates: { '2026-12-24': '2026-12-22' },
    probeResults: [c('2026-12-24', 100), c('2026-12-24', 105), c('2027-01-08', 100)], exactResults: [c('2027-01-08', 100)] };
  const now = at('2026-12-22'), r = rebaseOptionProbe(probe, now)!;
  assert.deepEqual([r.weeklyExpiry, r.exactResults!.length, r.chainDate], ['2026-12-24', 2, '2026-12-22']);
  assert.equal(probe.weeklyExpiry, '2027-01-08');
  const same = { ...probe, weeklyExpiry: '2026-12-24' };
  assert.equal(rebaseOptionProbe(same, now), same);
  const missing = { ...probe, probeResults: [c('2027-01-08', 100)] };
  assert.equal(rebaseOptionProbe(missing, now), missing);
  assert.equal(rebaseOptionProbe(null, now), null);
});
