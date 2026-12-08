'use client';

import { useEffect, useState } from 'react';
import { isAppInForeground } from '@/lib/native/appActivity';
import { latestNightQuote, isNightPrint, nightSymbols, nightWindow, type NightQuote } from '@/lib/nightQuote';

// Prints and PRE confirmations seen this night survive a symbol switch (leaving and re-opening a
// stock shows the NIGHT price already confirmed, not the older POST value, until a newer one arrives).
const memory = new Map<string, NightQuote>();
const preMemory = new Map<string, string>();

function fromMemory(old: Record<string, NightQuote>, requested: string[], w: NonNullable<ReturnType<typeof nightWindow>>, now: number) {
    for (const [s, q] of memory) if (!isNightPrint(q, w, now)) memory.delete(s);
    for (const [s, date] of preMemory) if (date !== w.date) preMemory.delete(s);
    const next: Record<string, NightQuote> = {};
    for (const s of requested) {
        if (preMemory.get(s) === w.date) continue;
        const q = latestNightQuote(old[s], memory.get(s), w, now);
        if (q) { next[s] = q; memory.set(s, q); }
    }
    const same = Object.keys(next).length === Object.keys(old).length && Object.entries(next).every(([s, q]) => old[s] === q);
    return same ? old : next;
}

/** Record a PRE trade the app confirmed itself (quotes/WS/ticker), for this night, across screens. */
export function markNightPre(symbol: string, date: string) {
    preMemory.set(symbol.toUpperCase(), date);
    memory.delete(symbol.toUpperCase());
}
export function nightPreSeen(symbol: string, date: string | undefined) {
    return !!date && preMemory.get(symbol.toUpperCase()) === date;
}

export const _nightMemoryForTest = { memory, preMemory, fromMemory };

export function useNightQuote(symbols: readonly string[]): Record<string, NightQuote> {
    const key = nightSymbols(symbols).sort().join(',');
    const [quotes, setQuotes] = useState<Record<string, NightQuote>>({});
    useEffect(() => {
        if (!key) {
            setQuotes(old => Object.keys(old).length ? {} : old);
            return;
        }
        const requested = key.split(',');
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController | undefined;
        let nextFetch = 0;

        const tick = () => {
            clearTimeout(timer);
            if (!isAppInForeground()) {
                controller?.abort();
                controller = undefined;
                return;
            }
            const now = Date.now();
            const w = nightWindow(now);
            if (!w) {
                setQuotes(old => Object.keys(old).length ? {} : old);
                nextFetch = 0;
                timer = setTimeout(tick, 60_000 - now % 60_000);
                return;
            }
            // A suspended WebView can resume in another night, even if the next fetch fails. Restore
            // what this night already confirmed for the requested symbols.
            setQuotes(old => fromMemory(old, requested, w, now));
            if (!controller && now >= nextFetch) {
                nextFetch = now + 60_000;
                const req = new AbortController();
                controller = req;
                // A request that never answers must not stop the refresh: give up after 20s so the
                // next 60s tick asks again.
                const giveUp = setTimeout(() => req.abort(), 20_000);
                void fetch('/api/live/night?symbols=' + encodeURIComponent(key), { signal: req.signal, cache: 'no-store' })
                    .then(async res => {
                        if (!res.ok) return;
                        const rows = await res.json();
                        const at = Date.now();
                        if (req.signal.aborted || !isAppInForeground() || at >= w.end) return;
                        for (const s of requested) {
                            const row = rows?.[s];
                            if (row?.pre === true) { preMemory.set(s, w.date); memory.delete(s); continue; }
                            const quote = latestNightQuote(memory.get(s), row, w, at);
                            if (quote) memory.set(s, quote);
                        }
                        setQuotes(old => fromMemory(old, requested, w, at));
                    }).catch(() => {}).finally(() => { clearTimeout(giveUp); if (controller === req) controller = undefined; });
            }
            timer = setTimeout(tick, Math.min(w.end - now, nextFetch > now ? nextFetch - now : 60_000));
        };
        tick();
        for (const event of ['visibilitychange', 'app:pause', 'app:resume']) document.addEventListener(event, tick);
        return () => {
            clearTimeout(timer);
            controller?.abort();
            for (const event of ['visibilitychange', 'app:pause', 'app:resume']) document.removeEventListener(event, tick);
        };
    }, [key]);
    // First render after (re)opening a stock: already show what this night confirmed, instead of
    // one frame of the older extended value before the effect restores it.
    const now = Date.now();
    const w = nightWindow(now);
    if (!w || !key) return quotes;
    let merged = quotes;
    for (const s of key.split(',')) {
        if (preMemory.get(s) === w.date) {
            if (merged[s]) { merged = { ...merged }; delete merged[s]; }
            continue;
        }
        const q = latestNightQuote(merged[s], memory.get(s), w, now);
        if (q && q !== merged[s]) merged = { ...merged, [s]: q };
    }
    return merged;
}
