import { yearCardPath } from './yearCard';
import { TICKER_RE } from '@/lib/signals/types';

/** Local destinations only. Native taps and ordinary web URLs share date validation. */
export const REPORT_OPEN_EVENT = 'signumhq:report-open';

/** week는 미국 시장 달력의 월요일. 기기 시간대에 따라 날짜가 바뀌지 않게 한다. */
export function earningsMonday(value: unknown): string | null {
    const day = reportDate(value);
    if (!day) return null;
    const date = new Date(day);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
}

/** lead(f=) = 알림 제목 맨 앞 종목 — 탭한 뒤 만나는 관문이 같은 종목으로 이어지게 한다(1/1). */
export function weeklyPushPath(locale: string, firstDate?: unknown, lead?: string | null): string {
    const week = earningsMonday(firstDate);
    const query = [week && `week=${week}`, lead && TICKER_RE.test(lead) && `f=${encodeURIComponent(lead)}`].filter(Boolean).join('&');
    return `/${locale}/app-view/earnings${query ? `?${query}` : ''}`;
}

/** 원격 경로는 직접 열지 않는다. 주간 실적 링크의 날짜만 받아 저장된 언어로 다시 만든다. */
export function weeklyTap(locale: string, path: unknown) {
    const match = typeof path === 'string' ? /^\/(?:ko|en|ja)\/app-view\/earnings\?(?:week=(\d{4}-\d{2}-\d{2})(?:&f=([A-Z][A-Z0-9.-]{0,9}))?|f=([A-Z][A-Z0-9.-]{0,9}))$/.exec(path) : null;
    const week = match?.[1] ? reportDate(match[1]) : null;
    const lead = match?.[3] ?? (week ? match?.[2] : null);
    return { target: weeklyPushPath(locale, week, lead), wide: week ? 1 as const : undefined };
}

export function nightPushPath(locale: string, watchlist: readonly string[]): string {
    return `/${locale}/app-view/cmd?t=${encodeURIComponent(watchlist[0] || 'NVDA')}`;
}

export function reportDate(value: unknown): string | null {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const ms = Date.parse(`${value}T12:00:00Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

export function reportPushPath(type: unknown, locale: string, date?: unknown, web = false): string | null {
    const loc = ['ko', 'en', 'ja'].includes(locale) ? locale : 'en';
    if (type === 'morning') return `/${loc}/app-view/guardian?tab=overview&brief=1`;
    if (type !== 'closing') return null;
    const day = reportDate(date);
    return `/${loc}/${web ? 'intel' : 'app-view/intel'}?tab=report${day ? `&date=${day}` : ''}`;
}

export function closingStockPath(locale: string, ticker: string, web = false): string {
    const t = encodeURIComponent(ticker);
    return web ? `/${locale}/ticker?ticker=${t}` : `/${locale}/app-view/cmd?t=${t}`;
}

/** 저장한 언어로 다시 만든다. 푸시가 실어 온 path와 url은 열지 않는다. */
export function closingTap(data: Record<string, string> | undefined, locale: string) {
    if (data?.type !== 'closing') return null;
    if (data.src === 'push_closing_why' && typeof data.t === 'string' && TICKER_RE.test(data.t)) {
        return { src: 'push_closing_why', target: closingStockPath(locale, data.t), report: false } as const;
    }
    const src = data.src === 'push_closing_control' ? 'push_closing_control' : 'push_closing';
    return { src, target: reportPushPath('closing', locale, data.date)!, report: true } as const;
}

export function morningTap(data: Record<string, string> | undefined, locale: string) {
    if (data?.type !== 'morning') return null;
    if ((data.src === 'push_morning_mine' || data.src === 'push_morning_pop') && typeof data.t === 'string' && TICKER_RE.test(data.t)) {
        return { src: data.src, target: closingStockPath(locale, data.t) } as const;
    }
    const src = data.src === 'push_morning_control' || data.src === 'push_morning_popctl' ? data.src : 'push_morning';
    return { src, target: reportPushPath('morning', locale)! } as const;
}

export function yearRecapTap(data: Record<string, string> | undefined, locale: string) {
    if (data?.type !== 'year_recap') return null;
    return yearCardPath(locale);
}

export function marketEventTap(data: Record<string, string> | undefined, locale: string) {
    if (data?.type !== 'market_event' || typeof data.t !== 'string' || !TICKER_RE.test(data.t)) return null;
    return closingStockPath(locale, data.t);
}

export const crossBriefUrl = (date: unknown): string => {
    const day = reportDate(date);
    return `/api/intel/cross-sector-brief${day ? `?date=${day}` : ''}`;
};

/** A pathname match alone loses a report tab/date on cold launch. */
export function matchesReportTarget(pathname: string, search: string, target: string): boolean {
    const url = new URL(target, 'https://local.invalid');
    if (pathname !== url.pathname) return false;
    const current = new URLSearchParams(search);
    return [...url.searchParams].every(([key, value]) => current.get(key) === value);
}
