import { useEffect, useReducer } from 'react';
import { nextOptionCloseMs } from '@/lib/marketSession';

/** Recheck displayed contracts at the next exchange close even when SWR keeps the same payload. */
export function useOptionSessionRollover() {
    const [generation, refresh] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        function schedule() {
            const now = Date.now();
            const close = nextOptionCloseMs(now);
            timer = setTimeout(() => {
                refresh();
                schedule();
            }, Math.max(1, close - now));
        }
        schedule();
        return () => clearTimeout(timer);
    }, []);
    return generation;
}
