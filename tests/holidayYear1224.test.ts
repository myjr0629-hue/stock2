/**
 * 휴장일 판정에 연도가 들어가는지 — 2026-12-24 수리.
 * 실행: node -r ./scripts/offline-test-preload.cjs -r ./scripts/offline-test-typescript.cjs tests/holidayYear1224.test.ts
 *
 * 예전 표는 «01-19» 처럼 연도가 없어서 2027-01-19(화) 같은 정상 거래일이 종일 휴장이 될 뻔했다.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOLIDAY_NAMES, calculateFallbackStatus } from '@/services/marketStatusProvider';
import { US_MARKET_HOLIDAYS, isNonTradingDay } from '@/lib/marketCalendar';

// 낮 12:00 ET (겨울 17:00Z · 여름 16:00Z — 어느 쪽이든 11~13시 사이라 정규장 안)
const noon = (d: string) => Date.parse(`${d}T16:30:00Z`);

// 1) 2026년 휴장일과 «월·일이 같은» 2027년 날짜는 평일이면 정규장이어야 한다
let checked = 0;
for (const h of US_MARKET_HOLIDAYS) {
    if (!h.startsWith('2026-')) continue;
    const next = h.replace('2026-', '2027-');
    if (isNonTradingDay(next)) continue;
    const s = calculateFallbackStatus(noon(next));
    assert.equal(s.isHoliday, false, `${next} 는 거래일`);
    assert.equal(s.session, 'regular', `${next} 낮은 정규장`);
    checked++;
}
assert.ok(checked >= 4, `검사한 날짜 ${checked}`);

// 2) 달력의 모든 휴장일은 휴장이고 이름이 있다
for (const h of US_MARKET_HOLIDAYS) {
    const s = calculateFallbackStatus(noon(h));
    assert.equal(s.isHoliday, true, h);
    assert.equal(s.session, 'closed', h);
}
assert.deepEqual(Object.keys(HOLIDAY_NAMES).sort(), [...US_MARKET_HOLIDAYS].sort());

// 3) 전날 저녁 선물 세션: 2027-01-17(일) 밤은 마틴 루서 킹의 날, 01-18(월) 밤은 정상
assert.equal(calculateFallbackStatus(Date.parse('2027-01-18T01:00:00Z')).isHolidaySession, true);
assert.equal(calculateFallbackStatus(Date.parse('2027-01-19T01:00:00Z')).isHolidaySession, false);

// 4) 연도 없는 휴장 목록이 화면 코드에 다시 생기지 않는다
for (const f of ['src/components/StockChart.tsx', 'src/services/marketStatusProvider.ts', 'src/app/api/admin/health-check/route.ts']) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /['"]\d{2}-\d{2}['"]/, f);
}
console.log(`holidayYear1224: ok (같은 월·일 거래일 ${checked}개)`);
