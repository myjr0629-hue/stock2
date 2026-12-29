import { Redis } from '@upstash/redis';
import { etDateOf } from '@/lib/marketCalendar';
import { saveCampaignStats } from '@/lib/push/campaignStats';
import type { ClosingRecord } from '@/lib/push/closingWhy';
import { nightDay, selectNightDevices } from '@/lib/push/nightFeature';
import { planPush } from '@/lib/push/send';
import { sendSignalPushes } from '@/lib/push/sendSignal';
import { RECAP_DAY, RECAP_SWITCH, recapCopy, recapMark, recapReady } from '@/lib/push/yearRecap';
import type { Loc } from '@/lib/signals/types';
import { getAuthoritativeCache } from '@/services/redisClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LOCALES: Loc[] = ['ko', 'en', 'ja'];
const BATCH_SIZE = 20;
const SEND_ALLOWANCE_MS = 55_000;

// 2027-01-01(미국 동부) 하루만 보내는 일회성 알림. 연말 종가로 갱신된 자료가 아니면 보내지 않는다.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const secret = process.env.CRON_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret || request.headers.get('authorization') !== `Bearer ${secret}`)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const dry = params.get('dry') === '1';
  const locale = params.get('locale') as Loc | null;
  if (locale === null ? !dry : !LOCALES.includes(locale)) return Response.json({ error: 'expected locale' }, { status: 400 });
  const now = Date.now();
  const skip = (reason: string) => Response.json({ locale, sent: 0, skipped: true, reason });
  try {
    if (!dry) {
      if (etDateOf(now) !== RECAP_DAY) return skip('outside-day');
      if (!recapReady()) return skip('stale-data');
      const flag = await getAuthoritativeCache(RECAP_SWITCH).catch(() => null);
      if (!flag?.ok || (flag.value !== 1 && flag.value !== '1')) return skip('switch-off');
    }
    const redis = Redis.fromEnv();
    const records: ClosingRecord[] = [];
    await planPush('morning', now, records);
    const list = records.flatMap(({ token, platform, locale: loc, data }) => {
      if ((locale && loc !== locale) || (data?.app && data.app !== 'signum')) return [];
      const copy = recapCopy(data?.watchlist?.t, loc);
      return copy ? [{ token, platform, loc, copy }] : [];
    });
    if (dry) {
      const count: Record<string, number> = {};
      const examples: Record<string, unknown[]> = {};
      for (const { loc, copy } of list) {
        count[loc] = (count[loc] ?? 0) + 1;
        const seen = examples[loc] ??= [];
        if (seen.length < 4 && !seen.some(x => (x as typeof copy).title === copy.title)) seen.push(copy);
      }
      return Response.json({ ready: recapReady(), targets: list.length, count, examples });
    }
    const loc = locale!;
    const day = nightDay(now, loc);
    const deadline = now + maxDuration * 1000 - SEND_ALLOWANCE_MS;
    const counters = { targets: list.length, sent: 0, fail: 0, unattempted: list.length, iosSent: 0, androidSent: 0 };
    const warnings: string[] = [];
    for (let i = 0; i < list.length && Date.now() < deadline; i += BATCH_SIZE) {
      try {
        const candidates = list.slice(i, i + BATCH_SIZE);
        const batch = await selectNightDevices(redis, candidates, day, true, recapMark);
        counters.targets -= candidates.length - batch.length;
        counters.unattempted -= candidates.length;
        if (!batch.length) continue;
        const items = batch.map(({ token, platform, copy }, j) => ({
          id: String(j), token, platform, title: copy.title, body: copy.body,
          data: { type: 'year_recap', locale: loc, src: 'push_year', ...(copy.ticker && { t: copy.ticker }) }, quiet: false, thread: 'year-recap',
        }));
        const outcomes = await sendSignalPushes(items).catch(() => null);
        for (const item of items) {
          if (outcomes?.get(item.id) === 'ok') {
            counters.sent++;
            counters[item.platform === 'ios' ? 'iosSent' : 'androidSent']++;
          } else counters.fail++;
        }
        // 응답이 유실된 경우에도 두 번 가지 않도록 표식은 남긴다.
        if (!outcomes) { warnings.push('send-result-unavailable'); break; }
      } catch { warnings.push('claim-failed'); break; }
    }
    if (!counters.targets) return skip('no-targets');
    if (!await saveCampaignStats(redis, 'push:stats:year2026', loc, counters).catch(() => false)) warnings.push('stats-failed');
    return Response.json({ locale: loc, ...counters, warnings });
  } catch {
    return Response.json({ error: 'year-recap-failed' }, { status: 503 });
  }
}
