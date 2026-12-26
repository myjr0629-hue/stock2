import assert from 'node:assert/strict';
import { HM_COPY, HM_SECTORS, buildHeatmap, pctText } from '../src/lib/seo/heatmapPage';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';

const T = (s: string) => Date.parse(s);
const pay = (at: string, session: string, over: any = {}) => ({ sectors: Object.fromEntries(HM_SECTORS.map((s, i) => [s.id, { meta: { computedAt: T(at) }, data: [
  { ticker: `A${i}`, price: 10, changePct: i - 4, session, ...over }, { ticker: `B${i}`, price: 10, changePct: 1, session, missingFields: ['changePct'] }] }])) });

// 토요일: 12/24(조기 폐장 13:00) 마감 뒤에 계산한 값만
const sat = T('2026-12-26T15:00:00Z');
let v = buildHeatmap(pay('2026-12-26T05:00:00Z', 'CLOSED'), sat);
assert.equal(v.date, '2026-12-24'); assert.equal(v.live, false); assert.equal(v.measured, 10); // 결측 표식 종목은 «—»
assert.equal(v.up, 5); assert.equal(v.down, 4); assert.equal(v.top!.p, 5); assert.equal(v.bottom!.p, -4);
assert.equal(v.bands[0].avg, 5);
assert.equal(buildHeatmap(pay('2026-12-24T19:00:00Z', 'POST'), sat).measured, 10);
assert.equal(buildHeatmap(pay('2026-12-24T17:00:00Z', 'REG'), sat).measured, 0); // 장중에 멈춘 값을 마감값으로 쓰지 않는다
assert.equal(buildHeatmap(pay('2026-12-23T22:00:00Z', 'POST'), sat).measured, 0); // 하루 전 값
assert.equal(buildHeatmap(pay('2026-12-26T05:00:00Z', 'CLOSED', { changePctSourceDate: '2026-12-23' }), sat).measured, 0);
// 월요일 장중(10:00 ET): 오늘 장중 값만, 30분 넘으면 버린다
const mon = T('2026-12-28T15:00:00Z');
v = buildHeatmap(pay('2026-12-28T14:55:00Z', 'REG'), mon); assert.equal(v.live, true); assert.equal(v.measured, 10); assert.equal(v.asOf, T('2026-12-28T14:55:00Z'));
assert.equal(buildHeatmap(pay('2026-12-28T14:55:00Z', 'PRE'), mon).measured, 0);
assert.equal(buildHeatmap(pay('2026-12-28T14:20:00Z', 'PRE'), mon).measured, 0);
assert.equal(buildHeatmap(pay('2026-12-28T14:31:00Z', 'REG'), T('2026-12-28T15:10:00Z')).measured, 0);
// 월요일 프리마켓(08:00 ET): 직전 거래일(12/24) 마감값
v = buildHeatmap(pay('2026-12-28T12:50:00Z', 'PRE'), T('2026-12-28T13:00:00Z')); assert.equal(v.date, '2026-12-24'); assert.equal(v.measured, 10);
for (const bad of [null, {}, { sectors: {} }, { sectors: { m7: { data: 'x' } } }]) assert.equal(buildHeatmap(bad, sat).measured, 0);
assert.equal(pctText(null), '—'); assert.equal(pctText(-1.26), '−1.3%'); assert.equal(pctText(2), '+2.0%'); assert.equal(pctText(-0.02), '0.0%'); assert.equal(pctText(0), '0.0%');
assert.ok((PV_GROUPS as readonly string[]).includes('heatmap'));
for (const l of ['en', 'ko', 'ja'] as const) { const c = HM_COPY[l]; assert.ok(c.title.length <= 60 && c.desc.length <= 170); assert.equal(c.faq.length, 4); }
console.log('✓ public heatmap');
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';
for (const p of ['/heatmap', '/ja/heatmap', '/en/heatmap/']) assert.equal(isFoundingBarExcludedPath(p), true);
for (const p of ['/ja/heatmaps', '/ja/today', '/pricing']) assert.equal(isFoundingBarExcludedPath(p), false);
