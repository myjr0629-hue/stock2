import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stealthMarketMedian } from '../src/lib/app/stealthMarket';

const res = (b: object) => ({ results: { stealth: b } });
// 블록 값 · 옛 저장본(행 값) · 날짜가 다르면 없음 · 후보가 없어도 블록 값
assert.equal(stealthMarketMedian(res({ session: '2026-12-24', marketStealth: 24, items: [] }), '2026-12-24'), 24);
assert.equal(stealthMarketMedian(res({ session: '2026-12-24', items: [{ marketStealth: 24 }] }), '2026-12-24'), 24);
assert.equal(stealthMarketMedian(res({ session: '2026-12-23', marketStealth: 24 }), '2026-12-24'), null);
assert.equal(stealthMarketMedian(res({ session: null, items: [] }), '2026-12-24'), null);
for (const bad of [null, {}, { results: {} }]) assert.equal(stealthMarketMedian(bad, '2026-12-24'), null);
assert.equal(stealthMarketMedian(res({ session: '2026-12-24', marketStealth: 0 }), '2026-12-24'), 0);
// 홈 카드가 «장외 비중 평균»을 은밀 점수 눈금으로 쓰지 않는다
const dash = readFileSync(join(__dirname, '../src/app/[locale]/app-view/dash/page.tsx'), 'utf8');
assert.equal(/ucMeta\.marketAvg|money\?\.darkPoolMarketAvg/.test(dash), false);
console.log('stealthMarket1227 ok');
