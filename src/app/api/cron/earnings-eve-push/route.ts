import { Redis } from '@upstash/redis';
import { saveCampaignStats } from '@/lib/push/campaignStats';
import { earnStatsKey, runEarnEve } from '@/lib/push/earningsEve';
import { earnWideStatsKey, runEarnEveWide } from '@/lib/push/earningsEveWide';
import { createBoardTickers, createNewbieMoveReader } from '@/lib/push/newbieWhy';
import { runNewbieD2 } from '@/lib/push/runNewbieD2';
import { loadEvents, loadNextEarnings } from '@/lib/push/runNewbieD1';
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
    const begun = now(); // 미리보기의 마감 시각도 후보 판정과 같은 시계로 계산한다.
    const result = await runEarnEve({
      redis, now, dry,
      card: async ms => (await readOneStockCard(ms, now)).card,
      send: sendSignalPushes,
      stats: (day, loc, sent, fail) => saveCampaignStats(redis, earnStatsKey(day), loc, { sent, fail, tap: 0 }),
    });
    // 넓힌 모드(earnings-eve-wide:on)는 기존 발송 뒤에 돈다 — 같은 회차에서 기존 D-1·실적 전날 기록을 보고 건너뛴다.
    // 실패해도 기존 결과는 그대로 돌려준다.
    const wide = await runEarnEveWide({
      redis, now, dry, until: begun + 240_000,
      events: async ms => (await import('@/services/earningsEveWideEvents')).readWideEvents(ms),
      send: sendSignalPushes,
      stats: (day, loc, sent, fail) => saveCampaignStats(redis, earnWideStatsKey(day), loc, { sent, fail, tap: 0 }),
    }).catch(() => ({ mode: 'wide', error: 'earn-eve-wide-failed' }));
    // ★12/20 신규 D+2(newbie-d2:on · 기본 꺼짐)는 이 매시 회차의 «현지 19시대»에 맞춰 마지막에 돈다 — 같은 회차의 실적 전날·넓힌 발송 기록을 보고 건너뛴다.
    // 새 Vercel 크론 없이 시간대마다 저녁 한 번을 맞추려고 신규 D+1 크론(하루 2회) 대신 여기에 붙였다. 실패해도 기존 결과는 그대로.
    const newbieD2 = await runNewbieD2(redis, dry, {
      now, until: begun + 280_000,
      events: loadEvents,
      moves: createNewbieMoveReader(),
      board: createBoardTickers(),
      card: loadNextEarnings,
      send: async item => (await sendSignalPushes([item])).get(item.id),
    }).catch(() => ({ error: 'newbie-d2-failed' }));
    return Response.json({ ...result, wide, newbieD2 }, { headers });
  } catch {
    return Response.json({ error: 'earn-eve-failed' }, { status: 503, headers });
  }
}
