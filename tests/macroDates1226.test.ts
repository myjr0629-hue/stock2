// 2027 연준·물가·고용 일정 — 요일·개수·현지 시각이 본문과 같다
import assert from 'node:assert/strict';
import { CPI_2027, FOMC_2027, JOBS_2027, macroBlocks, macroLink } from '../src/lib/seo/macroDates2027';
import { CONCEPTS } from '../src/lib/seo/concepts';
const wd = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
assert.equal(FOMC_2027.length, 8); assert.equal(CPI_2027.length, 12); assert.equal(JOBS_2027.length, 12);
for (const [a, b] of FOMC_2027) { assert.equal(wd(a), 2); assert.equal(wd(b), 3); }
for (const d of JOBS_2027) assert.equal(wd(d), 5, d);
for (const a of [CPI_2027, JOBS_2027]) a.forEach((d, i) => { assert.equal(Number(d.slice(5, 7)), i + 1); assert.ok(wd(d) > 0 && wd(d) < 6); });
const get = (l: 'ko' | 'ja' | 'en', id: string) => macroBlocks(l).find((b) => b.id === id)!.rows;
assert.equal(get('ko', 'fomc')[0].when, '한국 시간 1월 28일(목) 04:00');
assert.equal(get('ko', 'fomc')[1].when, '한국 시간 3월 18일(목) 03:00');
assert.equal(get('ko', 'fomc')[7].when, '한국 시간 11월 18일(목) 04:00');
assert.equal(get('ko', 'fomc')[6].when, '전략 회의 · 금리 결정 없음'); assert.equal(get('en', 'fomc').filter((r) => /ET$/.test(r.when)).length, 7);
assert.equal(get('ko', 'cpi')[0].when, '한국 시간 1월 13일(수) 22:30');
assert.equal(get('ja', 'jobs')[3].when, '日本時間 4月2日(金) 21:30');
assert.equal(get('en', 'fomc')[1].label, 'March 16–17 + projections'); assert.equal(get('en', 'cpi')[0].label, 'December data');
for (const l of ['en', 'ko', 'ja'] as const) {
  const c = CONCEPTS[l]['fomc-cpi-jobs-dates-2027'];
  assert.ok(c.title.length <= 60 && c.desc.length <= 185); assert.ok(!/undefined|NaN|null/.test(JSON.stringify(macroBlocks(l))));
}
assert.ok(macroLink('ko')); assert.equal(macroLink('en', Date.parse('2027-12-12T00:00:00Z')), null);
console.log('2027 경제 일정 통과', get('ja', 'fomc')[1]);
