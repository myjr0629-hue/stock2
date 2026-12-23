/**
 * 정규장에 공급사 REST 가 느리거나 실패했을 때 «오늘 가격»을 다른 확인된 값으로 만든다 (2026-12-24).
 *
 * 사고: 공급사 REST 응답이 종목당 1~25초로 늘어 live/ticker 는 함수 시간 초과, live/quotes 는 6~58초가 걸렸고,
 *   실시간이 끝내 실패한 종목은 저장본의 «어제 체결·어제 등락»이 정규장 값으로 나갔다.
 * 규칙(공급사 REST 호출 0):
 *   가격   = 가격 허브의 오늘 정규장 체결(acceptHubTick 규칙 그대로) 또는 15분 안의 오늘 정규장 저장 체결.
 *   기준선 = «직전 거래일» 날짜가 확인된 종가만. 날짜가 다르거나 모르면 쓰지 않는다.
 *   둘 중 하나라도 없으면 값을 만들지 않는다(0·어제 등락 금지).
 * 라우트는 느릴 때·실패했을 때만 이 모듈을 부른다 — 공급사가 정상이면 아무 일도 하지 않는다.
 */
import { acceptHubTick, fetchHubLast, regularOpenMs, HUB_TICK_MAX_AGE_MS, type HubLast } from '@/lib/hubLiveOverlay';
import { cashSessionPhaseAt, etDateOf, etLastClosedSessionDate, prevTradingDate } from '@/lib/marketCalendar';
import { priceAsOfET } from '@/lib/quoteBasis';
import { repairIntrinioRealtimeTimes } from '@/lib/vendorTime';
import { keepSessionScopedFresh, type RegularPreClose } from '@/services/extendedSessionClose';
import { peekOfficialSessionClose, SNAP_LAST_GOOD_PREFIX } from '@/services/intrinioClient';
import { mgetFromCache } from '@/services/redisClient';

/** 저장본·종가 읽기 상한 — 여기서도 오래 기다리면 뜻이 없다 */
const READ_TIMEOUT_MS = 1500;

export interface LivePrice { price: number; tradeMs: number; receivedAt: number | null; basis: 'fair_value' | 'trade'; source: string }
export interface RegularEvidence {
    /** 직전 거래일 날짜가 확인된 종가(없으면 null) */
    prevClose: number | null;
    /** 오늘 정규장 가격. base 는 이상 체결 검사용 전일 종가 */
    live(base: number): LivePrice | null;
}
type Row = { ticker: string; snapshot: any; error: string | null };

const within = <T>(p: Promise<T>, fallback: T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([p.catch(() => fallback), new Promise<T>((r) => { timer = setTimeout(() => r(fallback), READ_TIMEOUT_MS); })])
        .finally(() => clearTimeout(timer));
};

/** 그 체결이 오늘 정규장 체결인가 */
export function isTodayRegularTrade(tradeMs: number, nowMs: number): boolean {
    return tradeMs > 0 && tradeMs <= nowMs + 60_000 && etDateOf(tradeMs) === etDateOf(nowMs) && cashSessionPhaseAt(tradeMs) === 'regular';
}

/** 스냅샷 행의 실시간이 실패했는가 — 저장본으로 답했거나(_rtStale), 실시간 응답 없이 일봉 종가를 가격 자리에 놓았거나, 행이 없다 */
export function vendorRealtimeFailed(S: any): boolean {
    if (S?._eodDate) return false;   // 벌크 행은 hubLiveOverlay 가 맡는다
    return !(Number(S?.lastTrade?.p) > 0) || S._rtStale === true
        || (S.lastTrade.basis === 'eod_close' && !!S._intrinio && S._intrinio.source == null);
}

/** 종목별 근거를 모은다. onlyWithPrev: 전일 종가가 확인된 종목만 허브에 묻는다(없는 종목 때문에 매번 기다리지 않게). 던지지 않는다. */
export async function readRegularEvidence(symbols: string[], nowMs: number, onlyWithPrev = false): Promise<Map<string, RegularEvidence>> {
    const syms = [...new Set(symbols.map((s) => s.toUpperCase()))];
    const today = etDateOf(nowMs);
    const openMs = regularOpenMs(today);
    const lastClosed = etLastClosedSessionDate(nowMs);

    const readStored = async () => {
        const rows = await within(mgetFromCache<any>(syms.map((s) => SNAP_LAST_GOOD_PREFIX + s)), [] as any[]);
        const rts = syms.map((_, i) => (rows[i]?.rt ? repairIntrinioRealtimeTimes<any>(rows[i].rt, nowMs) : null));
        const prev = rts.map((rt) => {
            const c = Number(rt?.eod_close_price);
            return c > 0 && String(rt?.eod_close_date || '').slice(0, 10) === lastClosed ? c : null;
        });
        const need = syms.map((s, i) => ({ s, i })).filter(({ i }) => prev[i] == null);
        if (need.length) {
            // 우리 저장소의 공식 종가(날짜 일치·잠정값 제외). 공급사를 부르지 않는다.
            const found = await within(Promise.all(need.map(({ s }) => peekOfficialSessionClose(s, lastClosed, prevTradingDate(lastClosed)).catch(() => null))), [] as any[]);
            need.forEach(({ i }, k) => { if (Number(found[k]?.close) > 0) prev[i] = Number(found[k].close); });
        }
        return { rts, prev };
    };
    const stored = readStored();
    const ask = onlyWithPrev ? (await stored).prev.flatMap((p, i) => (p == null ? [] : [syms[i]])) : syms;
    const hubP: Promise<HubLast | null> = ask.length && openMs != null ? fetchHubLast(ask) : Promise.resolve(null);
    const [{ rts, prev }, hub] = await Promise.all([stored, hubP]);

    return new Map(syms.map((s, i) => [s, {
        prevClose: prev[i],
        live(base: number): LivePrice | null {
            const tick = hub?.ticks?.[s];
            const hubPrice = tick && openMs != null ? acceptHubTick(tick, { hubNowMs: hub!.now, openMs, refPrice: 0, prevClose: base }) : null;
            const rt = rts[i];
            const p = Number(rt?.last_price), t = Date.parse(rt?.last_time || '') || 0;
            const savedOk = p > 0 && isTodayRegularTrade(t, nowMs) && nowMs - t <= HUB_TICK_MAX_AGE_MS;
            if (hubPrice != null && !(savedOk && t > tick!.trade)) {
                return { price: hubPrice, tradeMs: tick!.trade, receivedAt: tick!.rx, basis: 'fair_value', source: 'equities_edge' };
            }
            return savedOk ? { price: p, tradeMs: t, receivedAt: null, basis: rt.source === 'equities_edge' ? 'fair_value' : 'trade', source: rt.source ?? 'intrinio_realtime' } : null;
        },
    }]));
}

/** 근거로 만든 정규장 스냅샷(라우트가 읽는 모양). 가격·기준선 중 하나라도 없으면 null. */
export function rescuedSnapshot(ticker: string, e: RegularEvidence | undefined, nowMs: number, S?: any): any | null {
    const prev = e?.prevClose;
    if (!e || !prev) return null;
    const live = e.live(prev);
    if (!live) return null;
    const change = live.price - prev;
    return {
        ticker,
        day: { c: live.price }, min: { c: live.price }, prevDay: { c: prev },
        lastTrade: { p: live.price, s: 0, t: live.tradeMs * 1e6, c: [], basis: live.basis, source: live.source },
        // PRE CLOSE 판정에는 원래 가격·시각 쌍을 그대로 준다(정규장 가격을 섞지 않는다)
        ...(S?.lastTrade ? { _preCloseSnapshot: S.lastTrade } : {}),
        priceBasis: live.basis, priceSource: live.source, priceTime: live.tradeMs, receivedAt: live.receivedAt,
        todaysChange: Math.round(change * 10000) / 10000,
        todaysChangePerc: Math.round((change / prev) * 1000000) / 10000,
        _intrinio: { source: live.source, session: 'REG', regularDate: etDateOf(nowMs), regularClose: live.price, prevClose: prev, hasExtendedTrade: false },
        _rescued: true,
    };
}

/** 마감 시간을 넘긴 live/quotes 의 행. 하나도 못 만들면 null(부르는 쪽이 공급사를 계속 기다린다). complete = 모든 종목을 만들었다. */
export async function lateRows(tickers: string[], nowMs: number): Promise<{ rows: Row[]; complete: boolean } | null> {
    const ev = await readRegularEvidence(tickers, nowMs);
    const rows = tickers.map((ticker): Row => {
        const snapshot = rescuedSnapshot(ticker, ev.get(ticker), nowMs);
        return snapshot ? { ticker, snapshot, error: null } : { ticker, snapshot: null, error: UNVERIFIED };
    });
    const made = rows.filter((r) => r.snapshot).length;
    return made ? { rows, complete: made === rows.length } : null;
}
/** 확인된 값이 없어 응답에서 뺄 행의 표식 */
export const UNVERIFIED = 'unverified_regular_price';

/** 제때 온 행 가운데 실시간이 실패한 것만 고친다. 오늘 정규장 체결이면 그대로 두고, 다른 세션 값이면 뺀다. */
export async function repairFailedRows(results: Row[], nowMs: number): Promise<Row[]> {
    const failed = results.filter((r) => vendorRealtimeFailed(r.snapshot));
    if (!failed.length) return results;
    const ev = await readRegularEvidence(failed.map((r) => r.ticker), nowMs, true);
    return results.map((r) => {
        if (!failed.includes(r)) return r;
        const snapshot = rescuedSnapshot(r.ticker, ev.get(r.ticker), nowMs, r.snapshot);
        if (snapshot) return { ...r, snapshot, error: null };
        if (r.error || isTodayRegularTrade(Number(r.snapshot?.lastTrade?.t) / 1e6, nowMs)) return r;
        return { ...r, snapshot: null, error: UNVERIFIED };
    });
}

/**
 * 종목별 스냅샷 조회에 정규장 마감 시간을 건다 — watchlist/batch · intel/fast · live/related 공용(2026-12-24).
 *   loads[i] 는 tickers[i] 의 «이미 시작한» 조회(스냅샷 또는 null). answerMs 까지 안 온 종목만 근거로 만들고, 하나라도 못 만들면 partialMs 까지 더 기다린다.
 *   그때도 확인 못 한 종목은 map 에 없다 → 부르는 쪽이 «못 잼»으로 표시한다(0·어제 등락 금지). 제때 왔지만 실시간이 실패한 행도 같은 규칙으로 고친다.
 *   pending 은 응답 뒤에 끝낼 남은 조회(공용 저장본을 채운다). 던지지 않는다.
 */
export async function loadRegularSnapshots(tickers: string[], loads: Promise<any>[], limits: { prepareMs?: number; answerMs?: number; partialMs?: number } = {}):
    Promise<{ map: Record<string, any>; late: boolean; unverified: string[]; pending: Promise<unknown> }> {
    const { prepareMs = 2500, answerMs = 4000, partialMs = 6000 } = limits;
    const startedAt = Date.now();
    const rows: Row[] = tickers.map((ticker) => ({ ticker, snapshot: null, error: PENDING }));
    const pending = Promise.all(loads.map((p, i) => p.then(
        (snapshot) => { rows[i] = { ticker: tickers[i], snapshot: snapshot ?? null, error: null }; },
        () => { rows[i] = { ticker: tickers[i], snapshot: null, error: 'vendor_failed' }; },
    )));
    const bad = (r: Row) => r.error === PENDING || vendorRealtimeFailed(r.snapshot);
    const rescued = new Map<string, Row>();
    const available = () => rows.map((r) => {
        if (!bad(r)) return r;
        const fixed = rescued.get(r.ticker);
        if (fixed) return fixed;
        return isTodayRegularTrade(Number(r.snapshot?.lastTrade?.t) / 1e6, Date.now()) ? r : { ticker: r.ticker, snapshot: null, error: UNVERIFIED };
    });
    let prepare: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const late = new Promise<Row[]>((resolve) => {
        // 연관 종목은 보조 조회까지 포함해 같은 시각에 마감한다.
        if (answerMs === partialMs) timer = setTimeout(() => resolve(available()), answerMs);
        prepare = setTimeout(async () => {
            const made = await lateRows(rows.filter(bad).map((r) => r.ticker), Date.now()).catch(() => null);
            if (done) return;
            for (const r of made?.rows ?? []) if (r.snapshot) rescued.set(r.ticker, r);
            if (answerMs !== partialMs) timer = setTimeout(() => resolve(available()),
                Math.max(0, startedAt + (made?.complete ? answerMs : partialMs) - Date.now()));
        }, prepareMs);
    });
    let isLate = false;
    let got: Row[];
    try {
        const ready = pending.then(() => {
            clearTimeout(prepare);
            return answerMs === partialMs && !done ? repairFailedRows(rows, Date.now()).catch(() => rows) : rows;
        });
        got = await Promise.race([ready, late.then((r) => { isLate = true; return r; })]);
    } finally {
        done = true;
        clearTimeout(prepare);
        clearTimeout(timer);
    }
    if (!isLate && answerMs !== partialMs) got = await repairFailedRows(got, Date.now()).catch(() => got);
    const map: Record<string, any> = {};
    for (const r of got) if (r.snapshot) map[r.ticker] = r.snapshot;
    return { map, late: isLate, unverified: tickers.filter((t) => !map[t]), pending };
}
const PENDING = 'pending';

/** live/ticker 의 스냅샷 하나. 고칠 수 없고 다른 세션 값이면 가격 자리를 비운다(어제 값을 오늘 가격으로 내지 않는다). */
export async function repairTickerSnapshot(ticker: string, S: any, nowMs: number): Promise<any> {
    if (!vendorRealtimeFailed(S)) return S;
    const ev = (await readRegularEvidence([ticker], nowMs, true)).get(ticker);
    const fixed = rescuedSnapshot(ticker, ev, nowMs, S);
    if (fixed) return fixed;
    if (isTodayRegularTrade(Number(S?.lastTrade?.t) / 1e6, nowMs)) return S;
    return ev?.prevClose ? { ticker, prevDay: { c: ev.prevClose } } : {};
}

const pct = (frac: number | null) => (frac == null ? null : Math.round(frac * 10000) / 100);

/**
 * 마감 시간을 넘긴 live/ticker 의 응답 — 마지막 정상본의 가격·등락만 오늘 값으로 바꾼다(순수 함수). 쓸 수 없으면 null.
 *   sameDay  저장본이 «오늘 정규장»에 계산된 것인가(라우트가 날짜·세션·체결 시각으로 판정). 이때만 저장본 가격을 15분까지 그대로 쓴다.
 *   아니면(프리·어제 마감 뒤 저장본) 오늘 체결과 확인된 전일 종가가 둘 다 있어야 하고, 고저·호가 같은 지난 세션 값은 비운다.
 */
export function lateTickerPayload(lastGood: any, e: RegularEvidence | undefined, opts: { sameDay: boolean; pre: RegularPreClose | null; nowMs: number }): any | null {
    const { sameDay, nowMs } = opts;
    const today = etDateOf(nowMs), lastClosed = etLastClosedSessionDate(nowMs);
    const savedBase = sameDay && lastGood.baseline?.dateET === lastClosed ? Number(lastGood.prices?.prevRegularClose) : 0;
    const base = e?.prevClose ?? (savedBase > 0 ? savedBase : null);
    if (!base) return null;
    const live = e?.live(base) ?? null;
    const savedMs = sameDay ? payloadTradeMs(lastGood.timestampET, nowMs) : 0;
    const savedPrice = Number(lastGood.price);
    // 가격 = 전일 종가와 «정확히» 같은 저장본은 못 잰 보합의 지문이라 체결 없이는 쓰지 않는다
    const savedOk = savedPrice > 0 && savedPrice !== base && savedMs > 0 && nowMs - savedMs <= HUB_TICK_MAX_AGE_MS;
    if (!live && !savedOk) return null;
    const price = live ? live.price : savedPrice;
    const frac = (price - base) / base;
    const abs = Math.round((price - base) * 100) / 100;
    const asOf = live ? priceAsOfET('REG', null, live.tradeMs, nowMs) : lastGood.timestampET;
    const samePrev = Number(lastGood.prices?.prevRegularClose) === base;

    const own = sameDay && lastGood.extended?.preDate === today ? lastGood.extended : null;
    const pre = opts.pre ?? (own?.prePrice > 0 ? { price: own.prePrice, date: own.preDate, time: own.preTime, kind: own.preKind } : null);
    const preFrac = pre ? (pre.price - base) / base : null;
    const high = Number(lastGood.prices?.high), low = Number(lastGood.prices?.low);

    const out: any = {
        ...lastGood,
        session: 'REG', timestampET: asOf,
        price, changePct: frac, prevClose: base,
        display: { ...lastGood.display, price, changePctFrac: frac, changePctPct: pct(frac), changeAbs: abs, baselinePrice: base, baselineLabel: 'REG vs Prev Close', priceLabel: 'Market', asOfET: asOf },
        changesFrac: { ...lastGood.changesFrac, REG: frac }, changesPct: { ...lastGood.changesPct, REG: pct(frac) },
        prices: {
            ...lastGood.prices, lastTrade: price, prevRegularClose: base, regularCloseToday: null, regularDate: today,
            prevPrevRegularClose: samePrev ? lastGood.prices?.prevPrevRegularClose ?? null : null,
            prevChangePct: samePrev ? lastGood.prices?.prevChangePct ?? null : null,
            high: sameDay && high > 0 ? Math.max(high, price) : null,
            low: sameDay && low > 0 ? Math.min(low, price) : null,
        },
        quote: live ? null : lastGood.quote ?? null,   // 새 체결가 옆에 옛 호가를 붙이지 않는다
        calc: { activePrice: price, baselinePrice: base, numerator: abs, denom: base, changePctFracComputed: frac, changePctFracDisplay: frac, changePctPctComputed: pct(frac), changePctPctDisplay: pct(frac), match: true },
        baseline: { ...lastGood.baseline, value: base, source: e?.prevClose ? 'verified previous close' : lastGood.baseline?.source, dateET: lastClosed, shownSessionET: today },
        ...(live ? { tsServer: nowMs, seq: nowMs } : {}),
        _stale: true, _staleReason: 'vendor_deadline',
        _lastGoodAgeMs: Math.max(0, nowMs - Number(lastGood._goodAt || 0)),
    };
    return keepSessionScopedFresh(out, {
        extended: { prePrice: pre?.price, preChangePct: preFrac, preDate: pre?.date, preKind: pre?.kind, preTime: pre?.time },
        prices: { prePrice: pre?.price }, changesFrac: { PRE: preFrac }, changesPct: { PRE: pct(preFrac) },
    });
}

/** 'MM/DD/YYYY, HH:mm'(ET) → 오늘 정규장이면 epoch ms, 아니면 0 */
export function payloadTradeMs(stamp: unknown, nowMs: number): number {
    const m = /^(\d{2})\/(\d{2})\/(\d{4}), (\d{2}):(\d{2})$/.exec(String(stamp ?? ''));
    const today = etDateOf(nowMs), openMs = regularOpenMs(today);
    if (!m || openMs == null || `${m[3]}-${m[1]}-${m[2]}` !== today) return 0;
    const ms = openMs + (Number(m[4]) * 60 + Number(m[5]) - 570) * 60_000;
    return ms >= openMs && ms <= nowMs && cashSessionPhaseAt(ms) === 'regular' ? ms : 0;
}
