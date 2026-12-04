import { adminAuthorized } from '@/lib/ai/adminAuth';
import { processShock } from '@/lib/futuresShock/service';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export async function GET(req: Request) {
    if (!process.env.CRON_SECRET?.trim() || !/^Bearer [^\s]+$/i.test(req.headers.get('authorization') || '') || !adminAuthorized(req.headers))
        return Response.json({ error: 'unauthorized' }, { status: 401 });
    try { return Response.json(await processShock(false), { headers: { 'Cache-Control': 'no-store' } }); }
    catch { return Response.json({ error: 'unavailable' }, { status: 503 }); }
}
