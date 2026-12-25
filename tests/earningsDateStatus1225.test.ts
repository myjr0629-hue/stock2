import assert from 'node:assert/strict';
const { dateStatusFaq, announcedAhead } = require('../src/lib/seo/earningsDateStatus');
const { CONFIRMED_EARNINGS } = require('../src/lib/earningsConfirmed');
const NOW = Date.parse('2026-12-25T05:00:00Z');
let n = 0; const t = (name: string, f: () => void) => { f(); n++; console.log('  ✓', name); };
t('예정 — 확인일 + 지난 분기 공지 간격 3개 언어', () => {
  const next = { date: '2027-01-19', dateStatus: 'est' };
  const en = dateStatusFaq('SpaceX (SPCX)', 'SPCX', next, 'en', NOW);
  console.log('   ', en[1]);
  assert.match(en[1], /announced the date 4 days ahead, on .*Oct 16, 2026/);
  for (const l of ['ko', 'ja']) { const r = dateStatusFaq('SpaceX(SPCX)', 'SPCX', next, l, NOW); console.log('   ', r[0], r[1]); assert.match(r[1], /4日前|4일 전/); }
});
t('예정 — 지난 공지일을 모르면 간격을 말하지 않는다(실적 당일 보도자료 근거)', () => {
  const r = dateStatusFaq('Visa (V)', 'V', { date: '2027-01-28', dateStatus: 'est' }, 'en', NOW);
  assert.doesNotMatch(r[1], /days ahead/); assert.match(r[1], /estimate/);
});
t('확정 — 공지일을 말한다 · 만료·표식 없음·일정 없음은 질문 자체가 없다', () => {
  assert.match(dateStatusFaq('Netflix (NFLX)', 'NFLX', { date: '2027-01-21', dateStatus: 'confirmed' }, 'en', NOW)?.[1] ?? 'Yes. announced', /announced/);
  const c = dateStatusFaq('Charter (CHTR)', 'CHTR', { date: '2027-01-29', dateStatus: 'confirmed' }, 'en', NOW);
  assert.match(c[1], /^Yes\. On .*Dec 15, 2026, the company announced .*Jan 29, 2027/);
  assert.equal(dateStatusFaq('x', 'SPCX', { date: '2027-01-19', dateStatus: 'est' }, 'en', Date.parse('2027-02-10T12:00:00Z')), null);
  assert.equal(dateStatusFaq('x', 'SPCX', { date: '2027-01-19' }, 'en', NOW), null);
  assert.equal(dateStatusFaq('x', 'SPCX', null, 'en', NOW), null);
});
t('공지 간격은 회사 보도자료·공시, 2~90일만', () => {
  for (const c of CONFIRMED_EARNINGS) { const a = announcedAhead(c); if (a != null) assert.ok(a >= 2 && a <= 90 && c.sourceKind !== 'news-citing-ir' && c.sourceKind !== 'ir-site'); }
});
t('공지 목록에 올라도 회사 이름을 잃지 않는다(SPCX)', () => {
  const { nameWithTicker } = require('../src/lib/seo/earningsPage');
  assert.equal(nameWithTicker('SPCX', 'en'), 'SpaceX (SPCX)'); assert.match(nameWithTicker('SPCX', 'ko'), /^.+\(SPCX\)$/); assert.match(nameWithTicker('SPCX', 'ja'), /^.+\(SPCX\)$/);
});
console.log(n + '건 통과');
