import assert from 'node:assert/strict';
import { closingGexText, countMoves, nextEventLines, sortRotation, withoutHolidayEvents, withoutHolidayLines } from '../src/components/intel/closingFacts';

const fmt = (v: number) => `${v > 0 ? '+' : '-'}${(Math.abs(v) / 1e6).toFixed(1)}M`;
// ① GEX — 실제 운영 라벨 두 가지. «Net» 같은 낱말은 나오지 않는다
assert.equal(closingGexText('Net GEX (aggregate, sector level): long gamma regime in all sectors', 5.3e8, fmt), '+530.0M');
assert.equal(closingGexText('+$530.9M (Positive Gamma, M7 Tech aggregate)', 1, fmt), '+$530.9M');   // 예전과 같은 글자
assert.equal(closingGexText('-$62.2M (Negative Gamma)', 1, fmt), '-$62.2M');
assert.equal(closingGexText('−$1.2 billion net', 1, fmt), '-$1.2billion');
assert.equal(closingGexText('Net GEX', null, fmt), '—');
assert.equal(closingGexText(undefined, null, fmt), '—');
assert.equal(closingGexText('Long gamma in 10 of 10 sectors', 2e6, fmt), '+2.0M');

// ② 순서 — 12/24 운영 저장본(바이오 1.03 → M7 0.77 → 클라우드 1.91)
const w = [{ sector: 'Bio Pulse', change: '+1.03%', changePct: 1.0326 }, { sector: 'M7', change: '+0.77%', changePct: 0.7733 }, { sector: 'Cloud Fortress', change: '+1.91%', changePct: 1.9098 }];
assert.deepEqual(sortRotation(w, 'leaders').map(r => r.sector), ['Cloud Fortress', 'Bio Pulse', 'M7']);
assert.equal(w[0].sector, 'Bio Pulse', '원본 배열은 그대로');
assert.deepEqual(sortRotation([{ change: '−0.40%' }, { change: '-0.95%' }], 'laggards').map(r => r.change), ['-0.95%', '−0.40%']);
assert.deepEqual(sortRotation([{ change: 'n/a' }, { change: '+2%' }], 'leaders').map(r => r.change), ['n/a', '+2%']);
assert.deepEqual(sortRotation(null, 'leaders'), []);

// ③ 승패 — 저장본의 종목 전부(클라우드 6승 1패) · 못 잰 종목은 total 에만
assert.deepEqual(countMoves([2.79, 2.67, 2.62, 2.6, 1.87, 0.84, -0.02]), { gainers: 6, losers: 1, total: 7 });
assert.deepEqual(countMoves([0, null, -1]), { gainers: 1, losers: 1, total: 3 });

// ④ 휴장일 일정 — 성탄절 CFTC 는 빼고 다음 거래일 일정은 남긴다
const events = [
    { date: '2026-12-25', timeEt: '2026-12-25 15:30 ET', event: 'CFTC Gold Speculative net positions', previous: 168.6, unit: 'K' },
    { date: '2026-12-25', timeEt: '2026-12-25 15:30 ET', event: 'CFTC S&P 500 speculative net positions', previous: -46.2, unit: 'K' },
    { date: '2026-12-28', timeEt: '2026-12-28 08:30 ET', event: 'Wholesale Inventories MoM (Nov)', estimate: 0.5, previous: 1, unit: '%' },
];
assert.deepEqual(withoutHolidayEvents(events).map(e => e.date), ['2026-12-28']);
const lines = ['IF CFTC Gold net positions at 2026-12-25 15:30 ET exceed 168.6K → THEN higher speculative gold longs are observed', 'IF CFTC S&P 500 net position rises above -46.2K → THEN speculative equity positioning improves'];
assert.deepEqual(withoutHolidayLines(lines, events), []);
assert.match(nextEventLines(withoutHolidayEvents(events), 'ko')[0], /^2026-12-28 08:30 ET .+ · 예상 0\.5% · 이전 1%$/);
assert.deepEqual(nextEventLines(withoutHolidayEvents(events), 'en'), ['2026-12-28 08:30 ET Wholesale Inventories MoM (Nov) · est. 0.5% · prev. 1%']);
// 평일 거래일 리포트(정규장 형태)는 한 글자도 달라지지 않는다
const normal = [{ date: '2026-12-18', event: 'CFTC Gold Speculative net positions' }, { date: '2026-12-17', event: 'Initial Jobless Claims' }];
const normalLines = ['IF CFTC Gold net positions rise → THEN …', 'IF 2026-12-17 08:30 ET claims exceed 230K → THEN …', 'IF VIX stays below VIX3M → THEN …'];
assert.deepEqual(withoutHolidayEvents(normal), normal);
assert.deepEqual(withoutHolidayLines(normalLines, normal), normalLines);
// 성금요일(증시만 휴장)의 고용지표는 실제로 발표된다
assert.equal(withoutHolidayEvents([{ date: '2026-04-03', event: 'Non Farm Payrolls' }]).length, 1);

console.log('closingFacts1227 ok');
