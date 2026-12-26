import { isUsMarketHoliday } from '@/lib/marketCalendar';
import { formatEventName } from '@/lib/econCalendarNames';

/** 장마감 리포트 화면·생성에서 함께 쓰는 순수 함수(2026-12-27). 저장된 옛 리포트에도 화면에서 그대로 적용된다. */

const AMOUNT = /[+\-−]?\s?\$?\s?\d[\d,]*(?:\.\d+)?\s?(?:[KMBT]\b|million|billion|trillion)/i;

/**
 * GEX 칸의 글자 — 리포트가 «+$530.9M (Positive Gamma…)» 처럼 금액을 줬으면 그 금액을,
 * «Net GEX (aggregate…)» 처럼 글로만 줬으면 같은 날짜 섹터 저장본의 GEX 합계를 쓴다. 둘 다 없으면 «—».
 * (예전엔 첫 낱말만 잘라 «Net» 이라고 그렸다)
 */
export function closingGexText(label: string | null | undefined, storedTotal: number | null, format: (v: number) => string): string {
    const amount = AMOUNT.exec(String(label ?? ''))?.[0].replace(/\s+/g, '').replace('−', '-');
    if (amount) return amount;
    return storedTotal != null && Number.isFinite(storedTotal) ? format(storedTotal) : '—';
}

/** 정부 기관이 쉬는 휴장일인가 — 성금요일(3·4월의 유일한 휴장일)은 증시만 쉬고 고용지표가 발표되므로 뺀다 */
function isAgencyHoliday(ymd: string): boolean {
    return isUsMarketHoliday(ymd) && !/^\d{4}-0[34]-/.test(ymd);
}

type DatedEvent = { date?: string; timeEt?: string; at?: string; event?: string };
const eventDay = (e: DatedEvent): string => /^\d{4}-\d{2}-\d{2}/.exec(String(e?.date || e?.timeEt || ''))?.[0] ?? '';

/** 휴장일에 잡힌 일정을 뺀다 — 공급사 달력은 휴일에도 정례 일정을 넣어 두고 나중에 다음 영업일로 옮긴다 */
export function withoutHolidayEvents<T extends DatedEvent>(events: readonly T[] | null | undefined): T[] {
    return (events ?? []).filter(e => !isAgencyHoliday(eventDay(e)));
}

/**
 * 촉매·위험·기회 문장에서 휴장일 일정을 말하는 줄을 뺀다.
 *   ① 문장에 적힌 날짜가 휴장일 ② 날짜는 없지만 그 기관(CFTC 등)의 일정이 전부 휴장일이었던 경우
 */
export function withoutHolidayLines(lines: readonly string[], events: readonly DatedEvent[] | null | undefined): string[] {
    const agency = (e: DatedEvent) => /^[A-Z]{3,5}\b/.exec(String(e?.event ?? ''))?.[0] ?? '';
    const kept = new Set(withoutHolidayEvents(events).map(agency));
    const gone = [...new Set((events ?? []).filter(e => isAgencyHoliday(eventDay(e))).map(agency))].filter(a => a && !kept.has(a));
    return lines.filter(line => {
        const days = String(line).match(/\d{4}-\d{2}-\d{2}/g) ?? [];
        if (days.some(isAgencyHoliday)) return false;
        return !(days.length === 0 && gone.some(a => String(line).includes(a)));
    });
}

type FiguredEvent = DatedEvent & { estimate?: number | string | null; previous?: number | string | null; unit?: string | null };

/** 다음 일정 두 줄 — «2026-12-28 08:30 ET 도매재고 전월비 (Nov) · 예상 0.5% · 이전 1%» */
export function nextEventLines(events: readonly FiguredEvent[] | null | undefined, locale: string, max = 2): string[] {
    const [est, prev] = locale === 'ko' ? ['예상', '이전'] : locale === 'ja' ? ['予想', '前回'] : ['est.', 'prev.'];
    const figure = (label: string, v: number | string | null | undefined, unit?: string | null) => (v == null || v === '' ? '' : `${label} ${v}${unit ?? ''}`);
    return (events ?? []).filter(e => e?.event && e?.timeEt).slice(0, max).map(e =>
        [`${e.timeEt} ${formatEventName(String(e.event), locale, true)}`, figure(est, e.estimate, e.unit), figure(prev, e.previous, e.unit)].filter(Boolean).join(' · '));
}

type RotationRow = { change?: string; changePct?: number };
const rowValue = (r: RotationRow): number | null => {
    if (typeof r.changePct === 'number' && Number.isFinite(r.changePct)) return r.changePct;
    const n = parseFloat(String(r.change ?? '').replace(/[−－]/, '-').replace('＋', '+'));
    return Number.isFinite(n) ? n : null;
};

/** 섹터 순서 — 강세는 많이 오른 순, 약세는 많이 내린 순. 숫자를 못 읽는 줄이 있으면 원래 순서를 둔다 */
export function sortRotation<T extends RotationRow>(rows: readonly T[] | null | undefined, side: 'leaders' | 'laggards'): T[] {
    const list = [...(rows ?? [])];
    if (list.some(r => rowValue(r) == null)) return list;
    return list.sort((a, b) => (side === 'leaders' ? 1 : -1) * ((rowValue(b) as number) - (rowValue(a) as number)));
}

/** 상승·하락 종목 수 — 그날 저장본에 있는 종목 전부. 등락을 못 잰 종목은 total 에만 남는다(보합은 상승 쪽, 예전과 같다) */
export function countMoves(changes: readonly (number | null | undefined)[]): { gainers: number; losers: number; total: number } {
    const measured = changes.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return { gainers: measured.filter(v => v >= 0).length, losers: measured.filter(v => v < 0).length, total: changes.length };
}
