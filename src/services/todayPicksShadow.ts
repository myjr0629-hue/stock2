import { randomUUID } from 'node:crypto';
import { mgetFromCache, setInCache } from './redisClient';
import { isNonTradingDay, prevTradingDate } from '@/lib/marketCalendar';
import { TP_LOCALES, type Loc, type TodayPick, type TodayPicksDoc } from '@/lib/todayPicks/types';

type LocalPick = Omit<TodayPick, 'what' | 'why' | 'push'> & { what: string; why: string; push: string };
export type ShadowDoc = Omit<TodayPicksDoc, 'items' | 'alternates'> & {
    batch: string; loc: Loc; items: LocalPick[]; alternates?: LocalPick[];
};
export const shadowKey = (loc: Loc, day: string) => `today-picks:shadow:${loc}:${day}`;

export async function saveShadow(doc: TodayPicksDoc, ttl: number) {
    const batch = randomUUID();
    const writes = await Promise.all(TP_LOCALES.map(loc => {
        const local = (p: TodayPick): LocalPick => ({ ...p, what: p.what[loc], why: p.why[loc], push: p.push[loc] });
        const snapshot: ShadowDoc = { ...doc, batch, loc, items: doc.items.map(local), alternates: doc.alternates?.map(local) };
        return setInCache(shadowKey(loc, doc.etDate), snapshot, ttl);
    }));
    if (writes.includes(false)) throw new Error('today-picks-shadow-write');
}

function combine(parts: (ShadowDoc | null)[], day: string): TodayPicksDoc | null {
    const [ko, en, ja] = parts;
    if (!ko || !en || !ja || !ko.batch || !parts.every((s, i) => s?.etDate === day && s.loc === TP_LOCALES[i] && s.batch === ko.batch)) return null;
    function join(k: LocalPick, e: LocalPick, j: LocalPick): TodayPick {
        return { ...k, what: { ko: k.what, en: e.what, ja: j.what }, why: { ko: k.why, en: e.why, ja: j.why },
            push: { ko: k.push, en: e.push, ja: j.push } };
    }
    const { batch, loc, items, alternates, ...meta } = ko;
    return { ...meta, items: items.map((p, i) => join(p, en.items[i], ja.items[i])),
        alternates: alternates?.map((p, i) => join(p, en.alternates![i], ja.alternates![i])) };
}

// Current trading day first. Weekends, holidays and a missed cron can use the last complete edition.
export async function latestShadow(day: string, oldest: string): Promise<TodayPicksDoc | null> {
    let date = isNonTradingDay(day) ? prevTradingDate(day) : day;
    while (date >= oldest) {
        const parts = await mgetFromCache<ShadowDoc>(TP_LOCALES.map(loc => shadowKey(loc, date)));
        const doc = combine(parts, date);
        if (doc) return doc;
        date = prevTradingDate(date);
    }
    return null;
}
