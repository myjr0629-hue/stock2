// 공개 이유 페이지와 같은 시세 저장본. 장전·장중에는 가격 허브의 묶음 체결로 다시 확인한다.
// 화면용 시세 API는 누락 종목을 개별 조회하고 캐시를 채우므로 드라이런에서도 쓰지 않는다.
import { fetchHubLast } from '@/lib/hubLiveOverlay';
import { etDateOf, prevTradingDate, sessionCloseMinutes } from '@/lib/marketCalendar';
import { etWallTimeToMs } from '@/lib/marketSession';
import type { MoveQuote, MoveSession } from '@/lib/signals/why';
import { readEodCloses } from './eodSnapshot';
import { peekOfficialSessionClose, SNAP_LAST_GOOD_PREFIX } from './intrinioClient';
import { mgetFromCacheStrict } from './redisClient';

type Saved = { at: number; rt?: { last_time?: string; last_price?: number; eod_close_date?: string; eod_close_price?: number;
    normal_market_hours_last_price?: number; normal_market_hours_last_time?: string } };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export async function readMoveQuotes(tickers: string[], session: MoveSession, now: number): Promise<Map<string, MoveQuote>> {
    const out = new Map<string, MoveQuote>();
    if (!tickers.length) return out;
    const date = etDateOf(now), previous = prevTradingDate(date);
    const put = (ticker: string, price: unknown, base: unknown, at: number) => {
        if (positive(price) && positive(base)) out.set(ticker, { date, session, at, change: (price - base) / base * 100 });
    };
    if (session === 'closed') {
        const at = etWallTimeToMs(date, sessionCloseMinutes(date));
        await Promise.all(tickers.map(async t => {
            const row = await peekOfficialSessionClose(t, date, previous).catch(() => null);
            if (row) put(t, row.close, row.prevClose, at);
        }));
        // 벌크에 오늘 종가가 아직 없으면 당일 공식 종가 필드와 전일 벌크를 대조한다.
        tickers = tickers.filter(t => !out.has(t));
        if (!tickers.length) return out;
    }
    const [saved, hub, eod] = await Promise.all([
        mgetFromCacheStrict<Saved>(tickers.map(t => SNAP_LAST_GOOD_PREFIX + t)).catch(() => []),
        session === 'closed' ? null : fetchHubLast(tickers),
        session === 'closed' ? readEodCloses().catch(() => null) : null,
    ]);
    tickers.forEach((t, i) => {
        const row = saved[i], rt = row?.rt;
        if (!row || !rt || !Number.isFinite(row.at) || row.at > now) return;
        if (session === 'closed') {
            const close = etWallTimeToMs(date, sessionCloseMinutes(date));
            if (rt.eod_close_date === date && eod?.date === previous) put(t, rt.eod_close_price, eod.rows.get(t)?.c, close);
            // 공식 종가는 마감 몇 시간 뒤에 온다. 그 전에 도는 아시아 아침 회차는 마감 2분 안의 마지막 정규장 체결로 확인한다.
            const last = Date.parse(rt.normal_market_hours_last_time ?? '');
            if (!out.has(t) && rt.eod_close_date === previous && last >= close - 120_000 && last <= close + 60_000)
                put(t, rt.normal_market_hours_last_price, rt.eod_close_price, close);
            return;
        }
        if (rt.eod_close_date !== previous) return;
        const tick = hub?.ticks[t];
        if (hub && hub.live !== false && Math.abs(hub.now - now) <= 60_000 && tick && tick.trade <= hub.now && hub.now - tick.trade <= 90_000) {
            put(t, tick.p, rt.eod_close_price, now - (hub.now - tick.trade));
        } else if (session === 'pre' && now - row.at <= 5 * 60_000) {
            // 장전에는 허브에 체결이 없는 종목이 있다. 저장 시각과 원천 체결 시각을 각각 검사한다.
            put(t, rt.last_price, rt.eod_close_price, Date.parse(rt.last_time ?? ''));
        }
    });
    return out;
}
