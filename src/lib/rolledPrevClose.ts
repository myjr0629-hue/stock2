/**
 * 장이 닫히면 야후 meta.previousClose 가 «방금 끝난 세션의 종가»로 넘어간다(previousClose === price → 등락률 0%).
 * 일봉에서 «가격이 속한 세션 바로 앞 거래일»의 종가를 날짜로 찾는다.
 *
 * 사고(2026-12-25 휴장): ES=F 7494.25 · 전일 7441.50(+0.71%) 인데 0.00% 로 나갔다. 일봉에서 맞는 값을 찾고도
 *   «이미 넘어간 야후 값과 0.5% 넘게 다르다»는 이유로 버렸다 → 0.5% 넘게 움직인 날은 마감 뒤·주말·휴일 내내 0%.
 * 직전 거래일 일봉이 비어 있으면(2026-07-24 사고) null — 더 오래된 봉으로 추측하지 않는다.
 */
import { etDateOf, prevTradingDate } from '@/lib/marketCalendar';

/** 미국 거래일 달력을 따르지 않는 심볼(24시간 코인·외환·ICE 달러지수)은 다루지 않는다 */
const followsUsCalendar = (symbol: string) => !symbol.endsWith('=X') && !symbol.endsWith('-USD') && symbol !== 'DX-Y.NYB';

export function prevCloseFromDaily(i: {
    symbol: string;
    marketTimeSec: number | null;
    daily: { ts: number; c: number | null | undefined }[];
}): number | null {
    if (!followsUsCalendar(i.symbol) || i.marketTimeSec == null || !(i.marketTimeSec > 0)) return null;
    // 선물은 18:00 ET 부터 다음 거래일 세션이다 → 6시간을 더한 날짜가 세션 날짜
    const shift = i.symbol.endsWith('=F') ? 6 * 3600 : 0;
    const want = prevTradingDate(etDateOf((i.marketTimeSec + shift) * 1000));
    let pick: number | null = null;
    for (const d of i.daily) {
        if (typeof d.c !== 'number' || !(d.c > 0.01) || !(d.ts > 0)) continue;
        if (etDateOf(d.ts * 1000) === want) pick = d.c;
    }
    return pick;
}
