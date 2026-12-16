import { Redis } from '@upstash/redis';
import { saveCampaignStats } from '@/lib/push/campaignStats';
import { earnStatsKey, runEarnEve } from '@/lib/push/earningsEve';
import { sendSignalPushes } from '@/lib/push/sendSignal';
import { readOneStockCard } from '@/services/oneStockCard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const secret = process.env.CRON_SECRET;
  const headers = { 'Cache-Control': 'no-store' };
  if (!secret || (request.headers.get('authorization') !== `Bearer ${secret}` && params.get('secret') !== secret))
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
  const dry = params.get('dry') === '1';
  const at = params.get('at');
  if ((params.has('dry') && !dry) || (at !== null && (!dry || !Number.isFinite(Date.parse(at)))))
    return Response.json({ error: 'Invalid preview' }, { status: 400, headers });
  try {
    const redis = Redis.fromEnv();
    const now = at ? () => Date.parse(at) : Date.now;
    const result = await runEarnEve({
      redis, now, dry,
      card: async ms => (await readOneStockCard(ms, now)).card,
      send: sendSignalPushes,
      stats: (day, loc, sent, fail) => saveCampaignStats(redis, earnStatsKey(day), loc, { sent, fail, tap: 0 }),
    });
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: 'earn-eve-failed' }, { status: 503, headers });
  }
}
