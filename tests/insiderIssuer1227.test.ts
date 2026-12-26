import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { issuerKey, isUnlistedTicker } from '../src/lib/rankings/unlisted';

// 상장사는 예전과 같은 열쇠(티커) — 상장사만 있는 날의 묶음·순서는 그대로다
for (const t of ['NVDA', 'NA', 'BRK.B']) assert.equal(issuerKey({ ticker: t, company: 'X' }), t);
// 서로 다른 비상장 회사는 갈라지고, 같은 회사의 표기 차이는 모인다
assert.notEqual(issuerKey({ ticker: 'N/A', company: 'Alpha REIT Inc.' }), issuerKey({ ticker: 'N/A', company: 'Beta Fund LP' }));
assert.equal(issuerKey({ ticker: 'NONE', company: 'Alpha REIT, Inc.' }), issuerKey({ ticker: '', company: 'ALPHA REIT INC' }));
assert.equal(issuerKey({ ticker: '', company: '' }), null);
const route = readFileSync(join(__dirname, '../src/app/api/ranking/route.ts'), 'utf8');
assert.equal((route.match(/issuerKey\(/g) ?? []).length, 2, '묶기와 상위 뽑기가 같은 열쇠를 쓴다');
// 티커 없음 판정 — NA 는 실제 상장 티커
for (const t of ['NONE', 'none', 'N/A', '', ' ', null, undefined]) assert.equal(isUnlistedTicker(t), true);
for (const t of ['NVDA', 'NA', 'BRK.B', 'ON']) assert.equal(isUnlistedTicker(t), false);
console.log('insiderIssuer1227 ok');
