import { nightSymbols, nightWindow } from '@/lib/nightQuote';
import { readNight } from '@/services/nightRead';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    const now = Date.now();
    const w = nightWindow(now);
    const symbols = nightSymbols((new URL(request.url).searchParams.get('symbols') || '').split(','));
    const rows = w && symbols.length ? await readNight(symbols, w, now) : {};
    return Response.json(Date.now() < (w?.end ?? 0) ? rows : {}, { headers: { 'Cache-Control': 'no-store' } });
}
