import assert from 'node:assert/strict';
import test from 'node:test';
import { cashSessionPhaseAt, prevTradingDate } from '../src/lib/marketCalendar';
import { resolveSessionPrices } from '../src/services/intrinioClient';
import { regularIntelRow } from '../src/lib/app/intelSessionChange';
import { measuredOrNull } from '../src/lib/app/intelMissing';
import { mergeRelatedRow } from '../src/lib/relatedRowMerge';
import { pickSnapshotClose } from '../src/lib/snapshotClosePrice';

const today = '2026-12-23', yesterday = '2026-12-22', earlier = '2026-12-21';
const bar = (date: string, close: number | string | null) => ({ date, close });
const reg = (bars: ReturnType<typeof bar>[], eodCloseDate = '', todayEt = today) =>
    resolveSessionPrices({ session: 'REG', todayEt, previousTradingDate: prevTradingDate(todayEt),
        bars, regularLastPrice: 101, regularLastTime: null, eodCloseDate, eodClosePrice: 100 });

test('월요일과 휴장 다음 거래일, 조기 폐장', () => {
    for (const [date, prev] of [['2026-12-21', '2026-12-18'], ['2026-09-08', '2026-09-04'], ['2026-12-28', '2026-12-24']]) {
        assert.equal(prevTradingDate(date), prev);
        assert.equal(reg([bar(date, 103), bar(prev, 99)], '', date).prevClose, 99);
        assert.equal(reg([bar(prevTradingDate(prev), 95)], prev, date).prevClose, 100);
    }
    assert.equal(cashSessionPhaseAt(Date.parse('2026-12-24T17:59Z')), 'regular');
    assert.equal(cashSessionPhaseAt(Date.parse('2026-12-24T18:00Z')), 'after-close');
    assert.equal(cashSessionPhaseAt(Date.parse('2026-12-25T16:00Z')), 'closed-day');
});
test('분할 없는 정상 일봉, 같은 날짜의 봉이 EOD보다 우선', () => {
    for (const bars of [[bar(yesterday, '99'), bar(earlier, 95)], [bar(today, 102), bar(yesterday, 99)]]) {
        const r = reg(bars, yesterday);
        assert.deepEqual([r.regularClose, r.prevClose, r.regularDate], [101, 99, today]);
    }
});
for (const [name, bars] of Object.entries({
    '어제 봉 누락': [bar(earlier, 95)], '오늘과 그저께만': [bar(today, 102), bar(earlier, 95)],
    '오늘 봉만': [bar(today, 102)], '빈 응답': [], '종가 없음': [bar(yesterday, null), bar(earlier, 95)],
    '잘못된 종가': [bar(yesterday, -1)],
})) {
    test(name + ' → 날짜 일치 EOD 또는 null', () => {
        assert.equal(reg(bars, yesterday).prevClose, 100);
        for (const wrong of [earlier, today, '']) assert.equal(reg(bars, wrong).prevClose, null);
    });
}
test('저장 전용 경로는 정규장 결측과 실제 보합을 구별한다', () => {
    for (const changePct of [null, 0]) assert.equal(pickSnapshotClose({
        rt: null, nowMs: Date.parse('2026-12-23T16:00Z'), price: 100, changePct,
    }).changePct, changePct);
});

const now = Date.parse('2026-12-23T16:00Z');
test('Intel 정규장 요청 실패 시 오늘 가격 훅만 허용하고 장전·어제 등락은 결측', () => {
    const hook = { price: 101, changePct: 1, session: 'reg' as const, at: now, ext: false, live: true };
    for (const session of ['CLOSED', 'PRE', 'POST', 'REG']) {
        const stale: any = { session, regularPriceDate: yesterday, price: 99, changePct: -3 };
        const read = (value?: typeof hook) => measuredOrNull(regularIntelRow(stale, today, value), 'changePct');
        assert.equal(read(), null);
        assert.equal(read({ ...hook, at: now - 86400000 }), null);
        assert.equal(read({ ...hook, at: Date.parse('2026-12-23T13:00Z') }), null);
        assert.equal(read(hook), 1);
        assert.equal(read({ ...hook, changePct: 0 }), 0);
    }
    const fresh: any = { session: 'reg', regularPriceDate: today, price: 100, changePct: 0 };
    assert.equal(regularIntelRow(fresh, today, hook), fresh);
    assert.equal(measuredOrNull(regularIntelRow({ ...fresh, missingFields: ['changePct'] }, today), 'changePct'), null);
});
test('연관 종목은 오늘 확인한 분모만 이어서 계산하고, 미도착 시 어제 행을 잇지 않는다', () => {
    const good = { session: today, price: 102, prevClose: 100, change: 2 };
    const missing = { session: today, price: null, prevClose: null, change: null };
    assert.equal(mergeRelatedRow<any>(good, missing, now).price, 102);
    assert.equal(mergeRelatedRow<any>({ ...good, session: yesterday }, missing, now).price, null);
    assert.equal(mergeRelatedRow<any>(good, { ...missing, price: 101 }, now).change, 1);
});

test('공개 GET 대조 도구 모의 응답 — 연관 4·섹터 10, 허용 오차 경계·결측·다른 날 제외', async () => {
    const { check } = require('../scripts/check-session-pct.cjs');
    const { APP_SECTOR_STOCKS } = require('../src/lib/app/intelSectorLists');
    const symbols = Object.values(APP_SECTOR_STOCKS as Record<string, string[]>).map(a => a[0]);
    const peers = ['AAPL', 'TSLA', 'AMZN', 'MSFT'].map(ticker => ({ ticker, price: 100, change: 0, session: today, asOf: now }));
    const data = symbols.map(ticker => ({ ticker, session: 'REG', price: 101, changePct: 1, missingFields: [] as string[] }));
    const quotes = Object.fromEntries(symbols.map(t => [t, { price: 101, changePercent: 1.1, session: 'regular', regularTime: now }]));
    let date = '12/22/2026';
    const read = async (url: string) => {
        if (url.includes('/chart?')) return { data: [{ etDate: yesterday }] };
        if (url.includes('/related?')) return { topRelated: peers };
        if (url.includes('/fast-all?')) return { sectors: { sample: { data, meta: { computedAt: now } } } };
        if (url.includes('/quotes?')) return { data: quotes };
        assert.ok(url.includes('fromdate=' + yesterday + '&todate=' + yesterday));
        return { data: { tradesTable: { rows: [{ date, close: '$100.00' }] } } };
    };
    const log = console.log, table = console.table;
    try {
        console.log = console.table = () => {};
        assert.equal(await check(read, now), true);
        peers[0].change = 0.11;
        assert.equal(await check(read, now), false);
        peers[0].change = 0;
        data[0].missingFields = ['changePct'];
        assert.equal(await check(read, now), false);
        data[0].missingFields = [];
        date = '12/21/2026';
        assert.equal(await check(read, now), false);
        await assert.rejects(check(read, Date.parse('2026-12-24T18:00Z')), /정규장/);
    } finally { console.log = log; console.table = table; }
});
