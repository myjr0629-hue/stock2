import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adjustForSplits, hasSplitLikeJump } from '../src/lib/market/splitAdjust';

const bar = (d: string, c: number, v = 100) => ({ date: `${d}T00:00:00.000Z`, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: v });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

// 정분할 10:1 — NFLX 2025-11-17 실측값
const nflx = [bar('2025-11-13', 1154.23), bar('2025-11-14', 1112.17), bar('2025-11-17', 110.29), bar('2025-11-18', 114.09)];
assert.equal(hasSplitLikeJump(nflx), true);
const a = adjustForSplits(nflx, [{ execution_date: '2025-11-17', split_to: 10 }]);
near(a[1].close, 111.217); near(a[1].open, 111.217); near(a[1].high, 112.32917); near(a[1].volume!, 1000);
assert.equal(a[2], nflx[2], '분할 뒤 봉은 같은 객체');
assert.equal(nflx[1].close, 1112.17, '입력은 바꾸지 않는다');
assert.equal(hasSplitLikeJump(a), false);

// 역분할 두 번 — 누적
const inv = [bar('2026-03-04', 1.93), bar('2026-03-05', 40.09), bar('2026-07-14', 4.28), bar('2026-07-15', 45.98)];
const b = adjustForSplits(inv, [{ execution_date: '2026-07-15', split_to: 0.1 }, { execution_date: '2026-03-05', split_to: 0.05 }]);
near(b[0].close, 1.93 * 20 * 10); near(b[1].close, 400.9); near(b[2].close, 42.8); near(b[3].close, 45.98);

// 분할이 아닌 큰 하락 — 이력에 없으면 그대로(같은 배열)
const crash = [bar('2026-05-01', 100), bar('2026-05-04', 48)];
assert.equal(adjustForSplits(crash, []), crash);
// 이미 보정돼 온 봉은 두 번 나누지 않는다
const done = [bar('2025-11-14', 111.2), bar('2025-11-17', 110.29)];
assert.equal(adjustForSplits(done, [{ execution_date: '2025-11-17', split_to: 10 }]), done);
// 분할일이 창보다 앞이거나 뒤 · 잘못된 이력 · 같은 줄 중복
assert.equal(adjustForSplits(nflx, [{ execution_date: '2025-01-02', split_to: 10 }, { execution_date: '2027-01-02', split_to: 10 }]), nflx);
assert.equal(adjustForSplits(nflx, [{ execution_date: '', split_to: 10 }, { execution_date: '2025-11-17', split_to: NaN }]), nflx);
near(adjustForSplits(nflx, [{ execution_date: '2025-11-17', split_to: 10 }, { execution_date: '2025-11-17', split_to: 10 }])[1].close, 111.217);
// 평범한 종목은 분할 이력을 조회하지 않는다
assert.equal(hasSplitLikeJump([bar('2026-05-01', 100), bar('2026-05-04', 85), bar('2026-05-05', 101)]), false);
assert.equal(adjustForSplits([], []).length, 0);

const api = fs.readFileSync('src/services/stockApi.ts', 'utf8');
assert.match(api, /timespan === 'day' \? await withSplitAdjustment\(symbol, rawRows\) : rawRows/);
const route = fs.readFileSync('src/app/api/chart/route.ts', 'utf8');
assert.match(route, /range === '1d' \? 'v5' : 'v6'/);
console.log('chartSplit1227 ok');
