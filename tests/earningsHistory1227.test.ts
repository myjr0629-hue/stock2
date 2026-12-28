// 종목 실적 화면 «지난 실적 N번의 주가 반응» — 자료 모양, 이어 붙이기, 오래된 표 숨김, 부호
import assert from 'node:assert/strict';
import { test } from 'node:test';
import data from '../src/data/earningsHistory.json';
import { PAST_COPY, moveText, pastReports, pastStats } from '../src/lib/seo/earningsHistory';

const NOW = Date.parse('2026-12-27T00:00:00Z');
test('자료 — 최신순 4~8회, 간격 55~130일, 변동 45% 이하', () => {
  for (const [t, rows] of Object.entries(data as unknown as Record<string, [string, string, number][]>)) {
    assert.ok(rows.length >= 4 && rows.length <= 8, t);
    rows.forEach(([d, h, p], i) => {
      assert.match(d, /^20\d\d-\d\d-\d\d$/); assert.ok(h === 'bmo' || h === 'amc', t); assert.ok(Math.abs(p) <= 45, t);
      if (i) { const g = (Date.parse(rows[i - 1]![0]) - Date.parse(d)) / 864e5; assert.ok(g >= 50 && g <= 130, `${t} ${d} 간격 ${g}`); }
    });
  }
});
test('알려진 값 — NVDA 2025-02-26 −8.48%, TSLA 2025-01-29 +2.87%', () => {
  const at = (t: string, d: string) => pastReports(t, [], NOW).find((r) => r.date === d)?.pct;
  assert.equal(at('NVDA', '2025-02-26'), -8.48); assert.equal(at('TSLA', '2025-01-29'), 2.87);
});
test('손으로 대조한 종목 — TSM·ASML·C 8회, 새로 상장한 SPCX 는 2회도 보인다', () => {
  for (const t of ['TSM', 'ASML', 'C']) {
    const rows = pastReports(t, [], NOW);
    assert.equal(rows.length, 8, t);
    rows.forEach((r, i) => { if (i) { const g = (Date.parse(rows[i - 1]!.date) - Date.parse(r.date)) / 864e5; assert.ok(g >= 75 && g <= 110, `${t} ${r.date} ${g}`); } });
  }
  const s = pastReports('SPCX', [], NOW), st = pastStats(s);
  assert.deepEqual(s.map((r) => [r.date, r.hour, r.pct]), [['2026-10-20', 'amc', 7.79], ['2026-08-04', 'amc', -13.61]]);
  assert.deepEqual([st.avg, st.up, st.down], ['10.7%', 1, 1]);
  const g = { ticker: 'SPCX', date: '2027-02-10', hour: 'amc', actualPct: 5 } as never;
  assert.equal(pastReports('SPCX', [g], Date.parse('2027-02-13T12:00:00Z')).length, 3);
});
test('새 채점 회차는 앞에 붙고 8회를 넘지 않는다 · 겹치는 회차는 한 번', () => {
  const g = (date: string) => ({ ticker: 'NVDA', date, hour: 'amc', actualPct: 5 }) as never;
  const later = Date.parse('2027-02-27T12:00:00Z');
  const rows = pastReports('NVDA', [g('2027-02-24'), g('2026-11-17')], later);
  assert.equal(rows.length, 8); assert.equal(rows[0]!.date, '2027-02-24');
  assert.equal(rows.filter((r) => r.date === '2026-11-17').length, 1);
});
test('다음 분기가 빠졌을 만큼 오래되면 그리지 않는다 · 반응일이 끝나기 전 회차도 뺀다 · 모르는 종목은 빈 표', () => {
  assert.deepEqual(pastReports('NVDA', [], Date.parse('2027-04-15T12:00:00Z')), []);
  assert.notEqual(pastReports('NVDA', [], Date.parse('2026-11-18T05:03:00Z'))[0]?.date, '2026-11-17');
  assert.deepEqual(pastReports('ZZZZ', [], NOW), []);
});
test('한 분기를 건너뛴 새 채점이 붙으면 «지난 N번»이라 부르지 않는다', () => {
  const g = { ticker: 'NVDA', date: '2027-05-26', hour: 'amc', actualPct: 5 } as never;
  assert.deepEqual(pastReports('NVDA', [g], Date.parse('2027-05-30T12:00:00Z')), []);
});
test('부호·요약', () => {
  assert.equal(moveText(0.04), '0.0%'); assert.equal(moveText(-0.04), '0.0%'); assert.equal(moveText(-8.48), '−8.5%'); assert.equal(moveText(2.87), '+2.9%');
  const s = pastStats([{ date: '2026-01-02', hour: 'amc', pct: 2 }, { date: '2025-10-02', hour: 'amc', pct: -4 }, { date: '2025-07-02', hour: 'bmo', pct: 0 }]);
  assert.deepEqual([s.n, s.up, s.down, s.avg, s.max.pct], [3, 1, 1, '2.0%', -4]);
  assert.equal(PAST_COPY.ko.title(8), '지난 실적 8번의 주가 반응');
});
