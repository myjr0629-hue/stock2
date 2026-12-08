import assert from 'node:assert/strict';
import { officialNextFomc, withOfficialFomc } from '../src/lib/fedwatchView';

// 12/8 실측: 스크랩이 «December 12, 2026 · D-4»를 줬지만 결정일은 12/9(연준 공표 달력)
const at = (iso: string) => Date.parse(iso);
assert.deepEqual(officialNextFomc(at('2026-12-08T01:00:00Z')), { date: '2026-12-09', days: 2 });   // ET 12/7 밤
assert.deepEqual(officialNextFomc(at('2026-12-08T15:00:00Z')), { date: '2026-12-09', days: 1 });
assert.deepEqual(officialNextFomc(at('2026-12-09T20:00:00Z')), { date: '2026-12-09', days: 0 });   // 결정 당일
assert.deepEqual(officialNextFomc(at('2026-12-10T15:00:00Z')), { date: '2027-01-27', days: 48 });
const out = withOfficialFomc({ hike: 100, noChange: 0, ease: 0, nextMeetingDate: 'December 12, 2026', daysUntilFomc: 4 }, at('2026-12-08T15:00:00Z'));
assert.equal(out.nextMeetingDate, 'December 9, 2026');
assert.equal(out.daysUntilFomc, 1);
assert.equal(out.hike, 100);
console.log('ok - FOMC 날짜·D-day 는 공식 달력');
