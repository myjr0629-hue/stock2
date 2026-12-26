import { isNonTradingDay, prevTradingDate } from '@/lib/marketCalendar';

/**
 * 휴장일 날짜로 온 옵션 체인 — 공급사는 휴장 평일(2026-12-25·2027-01-01…)에도 «최신» EOD 레코드를 낸다.
 * 그 레코드는 직전 거래일의 사본이다: 미결제약정은 같고 거래량만 전부 0 이다(12/25 운영 저장본 대조).
 * 그대로 «최신»으로 쓰면 다음 거래일 저녁까지 거래량·프리미엄이 0 이고 기준일이 휴장일로 나간다.
 *
 * 규칙: 거래일 체인은 «같은 객체»를 돌려준다(정규장 동작 불변). 휴장일 체인만 직전 거래일로 되돌린다.
 *   나이 상한은 바꾸지 않는다 — 날짜가 거래일이 될 뿐, 기존 판정(isRecentOptionSession·isTooStaleLevels)이 그대로 적용된다.
 */
export function chainSessionOf<T extends string | null | undefined>(date: T): T | string {
    return typeof date === 'string' && isNonTradingDay(date.slice(0, 10)) ? prevTradingDate(date.slice(0, 10)) : date;
}
export const isHolidayChainDate = (date: unknown): date is string =>
    typeof date === 'string' && isNonTradingDay(date.slice(0, 10));

/** 직전 거래일의 계약별 거래량·종가 — [거래량, 종가] */
export type SessionDay = Record<string, [number, number | null]>;
export const contractDayKey = (strike: unknown, type: unknown) => `${String(type || '').toLowerCase()[0] ?? ''}${Number(strike)}`;

/** 날짜를 지정해 받은 공급사 행 → 저장용. 그 세션 날짜의 행이 없으면 null(성공으로 보지 않는다). */
export function sessionDayFromRows(rows: any[] | null | undefined, session: string): SessionDay | null {
    const out: SessionDay = {};
    let n = 0;
    for (const r of rows ?? []) {
        if (r?.prices?.date !== session || !(Number(r?.option?.strike) > 0)) continue;
        const close = r.prices.close == null ? NaN : Number(r.prices.close);
        out[contractDayKey(r.option.strike, r.option.type)] = [Number(r.prices.volume) || 0, Number.isFinite(close) ? close : null];
        n++;
    }
    return n ? out : null;
}

type Probe = { weeklyExpiry?: string; chainDate?: string | null; chainDates?: Record<string, string> | null; exactResults?: any[]; probeResults?: any[] };

/** 이 저장본의 주간 만기가 휴장일 체인이면 되돌릴 거래일, 아니면 null. */
export function holidayProbeSession(probe: Probe | null | undefined): string | null {
    const d = probe?.chainDate ?? probe?.chainDates?.[probe.weeklyExpiry ?? ''] ?? null;
    return isHolidayChainDate(d) ? prevTradingDate(d.slice(0, 10)) : null;
}

/**
 * 수집기 저장본을 직전 거래일 체인으로 — 미결제약정·그릭스는 그대로, 거래량·종가는 그 거래일 것.
 * day 가 없으면(아직 못 받음) 거래량은 0 이 아니라 null 이다: 휴장일의 0 은 관측이 아니다.
 */
export function settleHolidayProbe<T extends Probe>(probe: T, day: SessionDay | null): T {
    if (!holidayProbeSession(probe)) return probe;
    const settle = (c: any) => {
        const exp = c?.details?.expiration_date;
        const own = c?.eodDate ?? c?._intrinio?.date ?? probe.chainDates?.[exp] ?? probe.chainDate;
        if (!isHolidayChainDate(own)) return c;
        const hit = day && exp === probe.weeklyExpiry
            ? day[contractDayKey(c.details?.strike_price ?? c.strike_price, c.details?.contract_type ?? c.contract_type)] ?? [0, null] : null;
        const volume = hit ? hit[0] : null;
        return {
            ...c,
            ...(c.eodDate ? { eodDate: chainSessionOf(c.eodDate) } : {}),
            ...(c.ivSourceDate ? { ivSourceDate: chainSessionOf(c.ivSourceDate) } : {}),
            day: { ...c.day, volume, v: volume, ...(hit?.[1] != null ? { close: hit[1] } : {}) },
        };
    };
    return {
        ...probe,
        chainDate: chainSessionOf(probe.chainDate ?? null),
        ...(probe.chainDates ? { chainDates: Object.fromEntries(Object.entries(probe.chainDates).map(([e, d]) => [e, chainSessionOf(d)])) } : {}),
        ...(probe.exactResults ? { exactResults: probe.exactResults.map(settle) } : {}),
        ...(probe.probeResults ? { probeResults: probe.probeResults.map(settle) } : {}),
    };
}

/** 저장된 구조 판본({ data, timestamp })의 기준일 — 이미 휴장일 날짜로 저장된 판본도 다시 계산하지 않고 바르게 읽힌다. */
export function settleStoredStructure<T>(value: T): T {
    const d = (value as any)?.data;
    if (!d || !isHolidayChainDate(d.chainDate)) return value;
    const im = d.impliedMove;
    return {
        ...(value as any),
        data: {
            ...d,
            chainDate: chainSessionOf(d.chainDate),
            ...(d.historyChainDate ? { historyChainDate: chainSessionOf(d.historyChainDate) } : {}),
            ...(d.ivSourceDate ? { ivSourceDate: chainSessionOf(d.ivSourceDate) } : {}),
            ...(im ? { impliedMove: { ...im, chainDate: chainSessionOf(im.chainDate), session: chainSessionOf(im.session) } } : {}),
        },
    };
}
