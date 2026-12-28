import { Redis } from '@upstash/redis';
import { etDateOf } from '@/lib/marketCalendar';
import { saveCampaignStats } from '@/lib/push/campaignStats';
import type { ClosingRecord } from '@/lib/push/closingWhy';
import { EVENT_SWITCH, EVENTS, eventMark, eventOn } from '@/lib/push/eventPush';
import { nightDay, selectNightDevices } from '@/lib/push/nightFeature';
import { planPush } from '@/lib/push/send';
import { sendSignalPushes } from '@/lib/push/sendSignal';
import type { Loc } from '@/lib/signals/types';
import { getAuthoritativeCache } from '@/services/redisClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LOCALES: Loc[] = ['ko', 'en', 'ja'];
const BATCH_SIZE = 20;
const SEND_ALLOWANCE_MS = 55_000;

// 날짜가 정해진 시장 소식(eventPush.ts)을 그날 한 번만 보낸다.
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
  const today = etDateOf(now);
  const event = eventOn(today) ?? (dry ? EVENTS.find(e => e.day > today) ?? null : null);
  if (!event) return skip('outside-day');
  try {
    if (!dry) {
      const flag = await getAuthoritativeCache(EVENT_SWITCH).catch(() => null);
      if (!flag?.ok || (flag.value !== 1 && flag.value !== '1')) return skip('switch-off');
    }
    const redis = Redis.fromEnv();
    const records: ClosingRecord[] = [];
    await planPush('morning', now, records);
    const list = records.flatMap(({ token, platform, locale: loc, data }) => {
      if ((locale && loc !== locale) || (data?.app && data.app !== 'signum')) return [];
      return [{ token, platform, loc, copy: event.copy[loc] }];
    });
    if (dry) {
      const count: Record<string, number> = {};
      for (const { loc } of list) count[loc] = (count[loc] ?? 0) + 1;
      return Response.json({ id: event.id, day: event.day, targets: list.length, count, copy: event.copy });
    }
    const loc = locale!;
    const day = nightDay(now, loc);
    const deadline = now + maxDuration * 1000 - SEND_ALLOWANCE_MS;
    const counters = { targets: list.length, sent: 0, fail: 0, unattempted: list.length, iosSent: 0, androidSent: 0 };
    const warnings: string[] = [];
    for (let i = 0; i < list.length && Date.now() < deadline; i += BATCH_SIZE) {
      try {
        const candidates = list.slice(i, i + BATCH_SIZE);
        const batch = await selectNightDevices(redis, candidates, day, true, eventMark(event.id));
        counters.targets -= candidates.length - batch.length;
        counters.unattempted -= candidates.length;
        if (!batch.length) continue;
        const items = batch.map(({ token, platform, copy }, j) => ({
          id: String(j), token, platform, title: copy.title, body: copy.body,
          data: { type: 'market_event', locale: loc, src: 'push_event', t: event.t }, quiet: false, thread: 'market-event',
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
    if (!await saveCampaignStats(redis, `push:stats:event:${event.id}`, loc, counters).catch(() => false)) warnings.push('stats-failed');
    return Response.json({ locale: loc, ...counters, warnings });
  } catch {
    return Response.json({ error: 'event-push-failed' }, { status: 503 });
  }
}
