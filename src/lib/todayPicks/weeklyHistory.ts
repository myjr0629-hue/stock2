import { scorecardPairOf } from '@/lib/earnings/earningsScorecard';
import type { EarnFacts } from './types';

export function lastFourMoves(entries: readonly { ticker: string; date: string; hour: string }[],
    records: readonly unknown[], now: number): EarnFacts['lastFour'] {
    if (entries.length !== 4 || new Set(entries.map(e => e.date)).size !== 4) return;
    let smaller = 0, larger = 0;
    for (const [i, entry] of entries.entries()) {
        const row = scorecardPairOf(records[i], now)?.row;
        if (!row || row.ticker !== entry.ticker || row.date !== entry.date || row.hour !== entry.hour) return;
        if (Math.abs(row.actualPct) < row.expectedPct) smaller++;
        if (row.beyond) larger++;
    }
    return { smaller, larger };
}
