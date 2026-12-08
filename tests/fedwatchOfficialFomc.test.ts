import assert from 'node:assert/strict';
import { officialNextFomc, withOfficialFomc } from '../src/lib/fedwatchView';

// 12/8 실측: 스크랩이 «December 12, 2026 · D-4»를 줬지만 결정일은 12/9(연준 공표 달력)
const at = (iso: string) => Date.parse(iso);
assert.deepEqual(officialNextFomc(at('2026-12-08T01:00:00Z')), { date: '2026-12-09', days: 2 });   // ET 12/7 밤
assert.deepEqual(officialNextFomc(at('2026-12-08T15:00:00Z')), { date: '2026-12-09', days: 1 });
assert.deepEqual(officialNextFomc(at('2026-12-09T20:00:00Z')), { date: '2026-12-09', days: 0 });   // 결정 당일
assert.deepEqual(officialNextFomc(at('2026-12-10T15:00:00Z')), { date: '2027-01-27', days: 48 });
const out = withOfficialFomc({ hike: 100, noChange: 0, ease: 0, nextMeetingDate: 'December 12, 2026', daysUntilFomc: 4, scrapedAt: '2026-12-05T03:13:03Z' }, at('2026-12-08T15:00:00Z'));
assert.equal(out.nextMeetingDate, 'December 9, 2026');
assert.equal(out.daysUntilFomc, 1);
assert.equal(out.hike, 100);
// 결정(12/9) 전 스크랩을 12/10 에 읽으면 확률은 지난 회의 것 — 새 회의 날짜를 붙이지 않는다
const passed = withOfficialFomc({ hike: 100, scrapedAt: '2026-12-05T03:13:03Z', nextMeetingDate: 'December 12, 2026', daysUntilFomc: 4 }, at('2026-12-10T05:00:00Z'));
assert.equal(passed.daysUntilFomc, null); assert.equal(passed.nextMeetingDate, null); assert.equal(passed.meetingPassed, true);
// 같은 회의 기간의 스크랩은 날짜를 공식 달력으로
assert.equal(withOfficialFomc({ hike: 100, scrapedAt: '2026-12-05T03:13:03Z' }, at('2026-12-08T15:00:00Z')).daysUntilFomc, 1);
// 달력 끝 이후엔 스크랩 날짜를 되살리지 않는다
const end = withOfficialFomc({ hike: 1, nextMeetingDate: 'November 17, 2027', daysUntilFomc: 4, scrapedAt: '2027-11-15T00:00:00Z' }, at('2027-11-18T05:00:00Z'));
// 10/28 회의용 10/7 스크랩을 12/8 에 복원 → 지난 회의 확률
assert.equal(withOfficialFomc({ hike: 73, scrapedAt: '2026-10-07T01:06:00Z' }, at('2026-12-08T15:00:00Z')).daysUntilFomc, null);
// 스크랩 시각 없음 → 날짜 붙이지 않음 · timestamp 만 있으면 그것으로 판정
assert.equal(withOfficialFomc({ hike: 73 }, at('2026-12-08T15:00:00Z')).daysUntilFomc, null);
// 저장 시각만 있으면(스크랩 시각 모름) 날짜를 붙이지 않는다
assert.equal(withOfficialFomc({ hike: 73, storedAt: '2026-12-10T10:00:00Z' }, at('2026-12-10T15:00:00Z')).daysUntilFomc, null);
assert.equal(withOfficialFomc({ hike: 73, timestamp: Date.parse('2026-12-10T10:00:00Z') }, at('2026-12-10T15:00:00Z')).daysUntilFomc, null);
assert.equal(end.daysUntilFomc, null); assert.equal(end.nextMeetingDate, null);
assert.equal(withOfficialFomc({ hike: 73, scrapedAt: Date.parse('2026-12-08T10:00:00Z') }, at('2026-12-08T15:00:00Z')).daysUntilFomc, 1);
assert.equal(withOfficialFomc({ hike: 73, scrapedAt: '2026-12-10T10:00:00Z', scrapedAtFromStore: true }, at('2026-12-10T15:00:00Z')).daysUntilFomc, null);
console.log('ok - FOMC 날짜·D-day 는 공식 달력');
