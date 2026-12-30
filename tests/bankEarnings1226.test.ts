// 은행 실적 발표일 화면 — 본문에 적은 날짜가 회사 공지 목록과 같고, 공지 없는 은행은 표에 넣지 않는다
import assert from 'node:assert/strict';
import { bankLink, bankMoves, bankRows, BANKS } from '../src/lib/seo/bankEarnings';
import { CONFIRMED_EARNINGS } from '../src/lib/earningsConfirmed';
import { CALENDAR_ONLY_EARNINGS } from '../src/lib/earningsCalendarOnly';
import { CONCEPTS } from '../src/lib/seo/concepts';

const day = (t: string) => CONFIRMED_EARNINGS.find((x) => x.ticker === t && x.date.startsWith('2027-01'))?.date;
for (const t of ['JPM', 'C', 'WFC', 'MS']) assert.equal(day(t), '2027-01-14', t);
assert.equal(day('BAC'), '2027-01-15'); assert.equal(day('GS'), '2027-01-19');
for (const l of ['en', 'ko', 'ja'] as const) {
  const rows = bankRows(l, '2026-12-26');
  assert.ok(rows.length >= 18 && rows.length <= BANKS.length);
  assert.deepEqual(rows.slice(0, 4).map((r) => r.ticker), ['JPM', 'WFC', 'C', 'MS']);
  assert.equal(new Set(rows.map((r) => r.ticker)).size, rows.length);
  for (const r of rows) assert.ok([...CONFIRMED_EARNINGS, ...CALENDAR_ONLY_EARNINGS].some((x) => x.ticker === r.ticker && x.date >= '2026-12-26'), r.ticker);
  assert.ok(!rows.some((r) => /undefined|NaN|null/.test(JSON.stringify(r))));
  assert.equal(bankRows(l, '2027-06-30').length, bankRows(l, '2027-06-30').filter((r) => r.date).length);
  const c = CONCEPTS[l]['bank-earnings-dates'];
  assert.ok(c.title.length <= 60 && c.desc.length <= 185, `${l} ${c.title.length} ${c.desc.length}`);
}
assert.match(bankLink('en', Date.parse('2027-01-31T20:00:00Z'))!, /January 2027/); assert.equal(bankLink('ko', Date.parse('2027-02-01T20:00:00Z')), null);
// 저장본이 비면 변동폭 줄을 만들지 않는다. 있으면 이번 발표 값만 쓴다
const now = Date.parse('2026-12-31T02:00:00Z');
const empty = { calendarOk: true, next: {}, pack: null, records: {}, recordsOk: true } as any;
for (const l of ['en', 'ko', 'ja'] as const) for (const x of Object.values(bankMoves(l, bankRows(l, '2026-12-30'), empty, now))) assert.deepEqual(x, []);
console.log('은행 실적 발표일 통과');
