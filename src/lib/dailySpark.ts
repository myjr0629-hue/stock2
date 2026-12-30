import { prevTradingDate } from '@/lib/marketCalendar';

/** live/ticker 가 RSI 용으로 이미 읽은 일봉에서 마지막 20개 종가(오래된 것부터)와 마지막 날짜. 추가 조회 없음. */
export function dailyCloses(newestFirst: readonly { c?: number | null }[], lastDate: string | null) {
    const closes = newestFirst.slice(0, 20).map(r => Number(r.c)).reverse();
    return lastDate && closes.length >= 2 && closes.every(c => Number.isFinite(c) && c > 0) ? { closes20: closes, closes20Date: lastDate } : {};
}

/**
 * 20거래일 그래프. session = 지금 표시하는 정규장 날짜, price = 그 정규장의 현재가 또는 종가.
 * 종가가 직전 거래일까지면 price 를 끝에 잇고, 같은 날짜면 마지막 점만 price 로 바꾼다. 그보다 오래됐으면 그리지 않는다(가운데가 빈 선을 만들지 않는다).
 */
export function dailySpark(display: any, session: string, price: number): number[] {
    const closes = display?.closes20, date = display?.closes20Date;
    if (!Array.isArray(closes) || closes.length < 2 || typeof date !== 'string') return [];
    if (date === session) return [...closes.slice(0, -1), price > 0 ? price : closes[closes.length - 1]].slice(-20);
    if (date !== prevTradingDate(session) || !(price > 0)) return [];
    return [...closes, price].slice(-20);
}

/**
 * live/ticker 저장본은 60초짜리라 다음 계산에서는 대개 없다. 직전 봉투의 선을 날짜가 이어질 때만 물려받는다(carryRsi 와 같은 방식).
 * sparkDate 없는 선(분석 저장본)은 마지막 점의 날짜를 몰라 물려받지 않는다.
 */
export function carrySparks(body: any, prev: any, session: string) {
    const before = new Map<string, any>((Array.isArray(prev?.body?.data) ? prev.body.data : []).map((q: any) => [q?.ticker, q]));
    for (const q of Array.isArray(body?.data) ? body.data : []) {
        if (q?.sparkline?.length >= 2) continue;
        const old = before.get(q?.ticker);
        const line = dailySpark({ closes20: old?.sparkline, closes20Date: old?.sparkDate }, session, q?.price);
        if (line.length) { q.sparkline = line; q.sparkDate = session; }
    }
}

/** 분석 저장본의 선은 어제 종가에서 끝난다. 정규장이고 마지막 점이 전일 종가와 같을 때만 현재가를 이어 다른 종목과 끝나는 날을 맞춘다. */
export function withToday(line: number[], session: string, prevClose: number, price: number): number[] {
    const last = line[line.length - 1];
    return session === 'REG' && price > 0 && prevClose > 0 && Math.abs(last / prevClose - 1) < 0.0002 ? [...line, price].slice(-20) : line;
}
