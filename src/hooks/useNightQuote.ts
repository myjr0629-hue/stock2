'use client';

import { useEffect, useState } from 'react';
import { isAppInForeground } from '@/lib/native/appActivity';
import { isNightPrint, nightSymbols, nightWindow, type NightQuote } from '@/lib/nightQuote';

export function useNightQuote(symbols: readonly string[]): Record<string, NightQuote> {
    const key = nightSymbols(symbols).sort().join(',');
    const [quotes, setQuotes] = useState<Record<string, NightQuote>>({});
    useEffect(() => {
        if (!key) {
            setQuotes(old => Object.keys(old).length ? {} : old);
            return;
        }
        const requested = key.split(',');
        const preDates = new Map<string, string>();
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
            // A suspended WebView can resume in another night, even if the next fetch fails.
            setQuotes(old => {
                const valid = Object.entries(old).filter(([s, q]) => requested.includes(s) && isNightPrint(q, w, now));
                return valid.length === Object.keys(old).length ? old : Object.fromEntries(valid);
            });
            if (!controller && now >= nextFetch) {
                nextFetch = now + 60_000;
                const req = new AbortController();
                controller = req;
                void fetch('/api/live/night?symbols=' + encodeURIComponent(key), { signal: req.signal, cache: 'no-store' })
                    .then(async res => {
                        if (!res.ok) return;
                        const rows = await res.json();
                        const at = Date.now();
                        if (req.signal.aborted || !isAppInForeground() || at >= w.end) return;
                        for (const s of requested) if (rows?.[s]?.pre === true) preDates.set(s, w.date);
                        const nextPre = new Set(requested.filter(s => preDates.get(s) === w.date));
                        setQuotes(old => {
                            const next: Record<string, NightQuote> = {};
                            for (const s of requested) {
                                const row = rows?.[s];
                                if (nextPre.has(s) || row?.status === 'none') continue;
                                if (isNightPrint(row, w, at)) next[s] = row;
                                else if (isNightPrint(old[s], w, at)) next[s] = old[s];
                            }
                            return next;
                        });
                    }).catch(() => {}).finally(() => { if (controller === req) controller = undefined; });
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
    return quotes;
}
