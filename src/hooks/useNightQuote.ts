'use client';

import { useEffect, useState } from 'react';
import { isAppInForeground } from '@/lib/native/appActivity';
import { isNightPrint, nightSymbols, nightWindow, type NightQuote } from '@/lib/nightQuote';

export function useNightQuote(symbols: readonly string[]): Record<string, NightQuote> {
    const key = nightSymbols(symbols).sort().join(',');
    const [quotes, setQuotes] = useState<Record<string, NightQuote>>({});
    useEffect(() => {
        if (!key) return;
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
                        setQuotes(old => {
                            const next: Record<string, NightQuote> = {};
                            for (const s of key.split(',')) {
                                const q = rows?.[s];
                                if (isNightPrint(old[s], w, at)) next[s] = old[s];
                                if (isNightPrint(q, w, at) && (!next[s] || Date.parse(q.time) >= Date.parse(next[s].time))) next[s] = q;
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
