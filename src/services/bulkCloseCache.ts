import { after } from 'next/server';
import type { SavedClose } from '@/lib/bulkQuoteClose';
import { sessionCloseMinutes } from '@/lib/marketCalendar';
import { etWallTimeToMs } from '@/lib/marketSession';
import { SNAP_LAST_GOOD_PREFIX } from './intrinioClient';
import { mgetFromCache } from './redisClient';

type Saved = { at: number; rt: {
    eod_close_date?: string; eod_close_price?: number;
    normal_market_hours_last_time?: string; normal_market_hours_last_price?: number;
    normal_market_hours_last_source?: string; source?: string;
} };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

function select(row: Saved | null, date: string, bell: number, now: number): SavedClose | undefined {
    if (!row?.rt || !positive(row.at) || row.at > now) return;
    const rt = row.rt;
    if (row.at >= bell && rt.eod_close_date === date && positive(rt.eod_close_price)) {
        return { date, price: rt.eod_close_price, time: 0, kind: 'close', source: 'intrinio_eod' };
    }
    // last_price 는 시간외 포함. 장중 edge 덧입힘은 체결이 아닌 공정가다.
    const source = rt.normal_market_hours_last_source ?? rt.source;
    const stamp = rt.normal_market_hours_last_time;
    if (typeof stamp !== 'string' || !/(Z|[+-]\d{2}:?\d{2})$/i.test(stamp)) return;
    const time = Date.parse(stamp);
    const price = rt.normal_market_hours_last_price;
    if (source === 'equities_edge' || !positive(price) || !(time >= bell - 120_000 && time <= bell && time <= row.at)) return;
    return { date, price, time, kind: 'live', source: source === 'delayed_sip' ? 'intrinio_realtime' : source || 'intrinio_realtime' };
}

type Entry = { retryAt: number; value?: SavedClose };
const memo = new Map<string, Entry>();

/** 첫 응답이 기다리는 상한. 화면은 그 세션에서 처음 받은 종가를 붙잡으므로 첫 응답부터 맞아야 한다. */
const WAIT_MS = 500;

/** 기존 공유 저장본만 묶어 읽는다. 상한을 넘긴 읽기는 다음 폴링에서 사용하고 실패해도 더 나은 체결은 유지한다. */
export async function bulkCloseCache(tickers: string[], date: string, now: number) {
    const key = (ticker: string) => date + ':' + ticker;
    const get = (ticker: string) => memo.get(key(ticker))?.value;
    if (!tickers.length) return get;
    if (memo.size > 5000) memo.clear();
    const bell = etWallTimeToMs(date, sessionCloseMinutes(date));
    const need = [...new Set(tickers)].filter(t => (memo.get(key(t))?.retryAt ?? 0) <= now).slice(0, 300);
    for (const t of need) memo.set(key(t), { retryAt: now + 30_000, value: get(t) });
    const works: Promise<void>[] = [];
    for (let i = 0; i < need.length; i += 100) {
        const batch = need.slice(i, i + 100);
        const work = mgetFromCache<Saved>(batch.map(t => SNAP_LAST_GOOD_PREFIX + t)).then(rows => {
            if (rows.length !== batch.length) return;
            rows.forEach((row, j) => {
                const picked = select(row, date, bell, Date.now());
                const entry = memo.get(key(batch[j]));
                if (!picked || !entry || entry.value?.kind === 'close') return;
                if (picked.kind === 'close' || picked.time > (entry.value?.time ?? 0)) entry.value = picked;
                if (picked.kind === 'close') entry.retryAt = Infinity;
            });
        }).catch(() => {});
        works.push(work);
        try { after(() => work); } catch { /* 요청 범위 밖 */ }
    }
    if (need.some(t => !get(t))) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.all(works), new Promise(r => { timer = setTimeout(r, WAIT_MS); })]);
        clearTimeout(timer);
    }
    return get;
}
