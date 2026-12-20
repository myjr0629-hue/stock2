import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyPayload, weeklyAheadKey } from '../src/lib/push/weeklyPreview';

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
