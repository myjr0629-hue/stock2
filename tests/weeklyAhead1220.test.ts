import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyPayload, weeklyAheadKey } from '../src/lib/push/weeklyPreview';
import { matchesReportTarget, weeklyTap } from '../src/lib/app/reportLink';
import { earningsWeekTarget } from '../src/components/app/earningsCalendarData';

const week = { today: '2026-12-20', start: '2026-12-21', end: '2026-12-25' };
const stocks = [{ ticker: 'JPM', pct: 6.1, marketCap: 800e9 }, { ticker: 'WFC', pct: 6.9, marketCap: 250e9 }];

test('ahead 가 있으면 «다가오는 실적» 문구', () => {
  const ko = weeklyPayload('ko', week, stocks, '2027-01-14')!;
  assert.match(ko.title, /^다가오는 실적 /);
  assert.match(ko.title, /JPM/);
  assert.doesNotMatch(ko.title, /다음 주/);
  const en = weeklyPayload('en', week, stocks, '2027-01-14')!;
  assert.match(en.title, /^Upcoming earnings from /);
  const ja = weeklyPayload('ja', week, stocks, '2027-01-14')!;
  assert.match(ja.title, /^今後の決算/);
});

test('ahead 없으면 기존 «다음 주» 문구 그대로', () => {
  assert.match(weeklyPayload('ko', week, stocks)!.title, /^다음 주 실적: /);
  assert.equal(weeklyPayload('ko', week, stocks.slice(0, 1), '2027-01-14'), null);
});

test('ahead 키 형식', () => {
  assert.equal(weeklyAheadKey('JPM', '2027-01-14'), 'push:weekly:ahead:JPM:2027-01-14');
});

test('ahead만 발표 주 월요일을 전달하고 탭은 저장된 언어로 연다', () => {
  for (const loc of ['ko', 'ja', 'en'] as const) {
    const base = `/${loc}/app-view/earnings`;
    assert.equal(weeklyPayload(loc, week, stocks)!.path, base + '?f=WFC');
    assert.deepEqual(weeklyTap('ko', base + '?f=WFC'), { target: '/ko/app-view/earnings?f=WFC', wide: undefined });
    const { path } = weeklyPayload(loc, week, stocks, '2027-01-14')!;
    assert.equal(path, base + '?week=2027-01-11&f=WFC', '제목 맨 앞 종목');
    assert.equal(weeklyTap('ko', base + '?week=2027-01-11').target, '/ko/app-view/earnings?week=2027-01-11', '종목 없는 옛 알림');
    const { target, wide } = weeklyTap('ko', path);
    assert.equal(target, '/ko/app-view/earnings?week=2027-01-11&f=WFC');
    assert.equal(wide, 1);
    assert.equal(matchesReportTarget('/ko/app-view/earnings', '', target), false);
    assert.equal(matchesReportTarget('/ko/app-view/earnings', '?week=2027-01-11&f=WFC', target), true);
  }
  assert.equal(weeklyPayload('en', week, stocks, '2027-01-01')!.path, '/en/app-view/earnings?week=2026-12-28&f=WFC');
});

test('옛 푸시·외부 경로·다른 화면·잘못된 쿼리는 일반 실적으로 연다', () => {
  const base = '/en/app-view/earnings';
  for (const path of [undefined, null, 1, base, base + '?week=2027-02-29',
    base + '?week=2027-01-11&week=2027-01-18', base + '?week=2027-01-11#extra',
    base + '?week=2027-02-29&f=WFC', base + '?week=2027-01-11&f=<x>', base + '?f=', base + '?f=WFC&week=2027-01-11', base + '?week=2027-01-11f=WFC',
    'https://example.org' + base + '?week=2027-01-11', '/ko/app-view/dash?week=2027-01-11']) {
    assert.deepEqual(weeklyTap('ja', path), { target: '/ja/app-view/earnings', wide: undefined });
  }
});

test('실적 화면은 지정 주 첫 발표일로만 이동하고 잘못된 값·빈 주는 무시한다', () => {
  const days = ['2026-12-30', '2027-01-08', '2027-01-14', '2027-01-15', '2027-01-25'].map(date => ({ date }));
  const target = (query: string) => earningsWeekTarget(new URLSearchParams(query).getAll('week'), days).landingDay;
  assert.equal(target('week=2027-01-11'), '2027-01-14');
  assert.equal(target('week=2026-12-28'), '2026-12-30');
  assert.equal(target('week=2027-01-04'), '2027-01-08');
  assert.equal(earningsWeekTarget(['2027-01-11'], []).landingDay, null);
  for (const query of ['', 'week=', 'week=2027-01-18', 'week=2027-1-11', 'week=2026-12-32',
    'week=2027-01-11&week=2027-01-04', 'week=2027-01-11T00:00Z']) assert.equal(target(query), null);
});
