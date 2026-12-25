/** 장 마감 뒤 0% 로 보이던 선물 등락률 — 2026-12-25 야후 실측값과 2026-07-24 «일봉 하루 빠짐» 사고값. 외부 통신 없음(fetch 대역). */
import assert from 'node:assert/strict';
import { prevCloseFromDaily } from '../src/lib/rolledPrevClose';
import { fetchOneQuote } from '../src/services/jobs/marketFeedJob';

const U = (mo: number, d: number, h: number, mi = 0) => Date.UTC(2026, mo - 1, d, h, mi) / 1000;
const ES = [{ ts: U(12, 21, 5), c: 7414.75 }, { ts: U(12, 22, 5), c: 7383.5 }, { ts: U(12, 23, 5), c: 7441.5 }, { ts: U(12, 24, 14, 30), c: 7494.25 }];
const pick = (symbol: string, marketTimeSec: number | null, daily = ES as { ts: number; c: number | null }[]) => prevCloseFromDaily({ symbol, marketTimeSec, daily });

const fake = (price: number, prev: number, time: number, daily: { ts: number; c: number | null }[]) => {
    globalThis.fetch = (async (u: string) => ({
        ok: true,
        json: async () => ({ chart: { result: [String(u).includes('interval=1d')
            ? { meta: {}, timestamp: daily.map((x) => x.ts), indicators: { quote: [{ close: daily.map((x) => x.c) }] } }
            : { meta: { regularMarketPrice: price, previousClose: prev, regularMarketTime: time }, timestamp: [], indicators: { quote: [{ close: [] }] } }] } }),
    })) as unknown as typeof fetch;
};

(async () => {
    const T = U(12, 24, 18, 14);
    assert.equal(pick('ES=F', T), 7441.5);
    assert.equal(pick('ES=F', null), null);
    // 18:00 ET 재개 뒤는 다음 거래일 세션: 12/23 18:30 ET → 직전은 12/23
    assert.equal(pick('ES=F', U(12, 23, 23, 30)), 7441.5);
    // 일요일 18:30 ET(12/27) → 직전 거래일은 12/24(12/25 휴장)
    assert.equal(pick('ES=F', U(12, 27, 23, 30)), 7494.25);
    // 지수는 6시간을 더하지 않는다
    assert.equal(pick('^VIX', U(12, 23, 21, 15)), 7383.5);
    // 직전 거래일 봉이 비면 추측하지 않는다 · 24시간 상품은 다루지 않는다
    assert.equal(pick('ES=F', T, ES.filter((d) => d.c !== 7441.5)), null);
    for (const s of ['BTC-USD', 'KRW=X', 'DX-Y.NYB']) assert.equal(pick(s, T), null);

    // 수집기 전체: 넘어간 야후 값(7494.25) → +0.71%
    fake(7494.25, 7494.25, T, ES);
    let q = await fetchOneQuote('ES=F');
    assert.equal(q?.prevClose, 7441.5);
    assert.equal(q!.changePct.toFixed(2), '0.71');
    // 장중(야후 전일 종가 정상)은 일봉을 부르지도 않고 그대로
    fake(7450, 7441.5, U(12, 24, 16), [{ ts: U(12, 23, 5), c: 1 }]);
    q = await fetchOneQuote('ES=F');
    assert.equal(q?.prevClose, 7441.5);
    // 7/24 사고: 직전 거래일 봉이 빠지고 3일 전 봉만 → 가짜 급락을 만들지 않는다
    fake(7445, 7445, U(7, 24, 20, 59), [{ ts: U(7, 22, 4), c: 7540 }, { ts: U(7, 24, 13, 30), c: 7445 }]);
    q = await fetchOneQuote('ES=F');
    assert.equal(q?.changePct, 0);
    console.log('rolledPrevClose: 통과');
})().catch((e) => { console.error(e); process.exit(1); });
