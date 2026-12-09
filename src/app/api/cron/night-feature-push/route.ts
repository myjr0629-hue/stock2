import { Redis } from '@upstash/redis';
import { etDateOf } from '@/lib/marketCalendar';
import { nightWindow } from '@/lib/nightQuote';
import { saveCampaignStats } from '@/lib/push/campaignStats';
import { NIGHT_COPY, nightDay, nightMark, selectNightDevices, type NightDevice, type NightLocale } from '@/lib/push/nightFeature';
import { planPush } from '@/lib/push/send';
import { sendSignalPushes } from '@/lib/push/sendSignal';
import { getAuthoritativeCache } from '@/services/redisClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const locales: NightLocale[] = ['ko', 'ja'];
const BATCH_SIZE = 20;
const SEND_ALLOWANCE_MS = 55_000;
// Manual one-time campaign (no Vercel cron). Stop well before 04:00 ET so no batch reaches the PRE session.
const NIGHT_END_MARGIN_MS = 15 * 60_000;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const secret = process.env.CRON_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret ||
      (request.headers.get('authorization') !== `Bearer ${secret}` && params.get('secret') !== secret))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const dry = params.get('dry') === '1';
  const locale = params.get('locale') as NightLocale | null;
  if (locale === null ? !dry : !locales.includes(locale)) {
    return Response.json({ error: 'expected locale ko or ja' }, { status: 400 });
  }

  const now = Date.now();
  const window = nightWindow(now);
  const skip = (reason: string) => Response.json({ locale, sent: 0, skipped: true, reason });
  try {
    if (!dry) {
      const flag = await getAuthoritativeCache('night-push:on').catch(() => null);
      if (!flag?.ok || (flag.value !== 1 && flag.value !== '1')) return skip('switch-off');
      if (!window || now < window.start || now >= window.pre - NIGHT_END_MARGIN_MS) return skip('outside-night');
    }

    const redis = Redis.fromEnv();
    const { targets } = await planPush('morning', now);
    const byLocale: Partial<Record<NightLocale, number>> = {};
    const selected: NightDevice[] = [];
    for (const loc of locale ? [locale] : locales) {
      const day = nightDay(now, loc);
      const devices = (['ios', 'android'] as const).flatMap(platform => targets[platform][loc].map(token => ({ platform, token })));
      const before = selected.length;
      for (let i = 0; i < devices.length; i += 100) {
        selected.push(...await selectNightDevices(redis, devices.slice(i, i + 100), day, false));
      }
      byLocale[loc] = selected.length - before;
    }
    if (dry) return Response.json({ targets: selected.length, byLocale });
    if (!selected.length) return skip('no-targets');

    const loc = locale!;
    const day = nightDay(now, loc);
    const deadline = Math.min(now + maxDuration * 1000 - SEND_ALLOWANCE_MS, window!.pre - NIGHT_END_MARGIN_MS);
    const withinBudget = () => Date.now() < deadline && etDateOf(Date.now()) === day.day;
    const counters = { targets: selected.length, sent: 0, fail: 0, unattempted: selected.length, iosSent: 0, androidSent: 0 };
    const warnings: string[] = [];
    for (let i = 0; i < selected.length && withinBudget(); i += BATCH_SIZE) {
      try {
        const candidates = selected.slice(i, i + BATCH_SIZE);
        const batch = await selectNightDevices(redis, candidates, day, true);
        const alreadyClaimed = candidates.length - batch.length;
        counters.targets -= alreadyClaimed;
        counters.unattempted -= alreadyClaimed;
        if (!batch.length) continue;
        if (!withinBudget()) {
          // 아직 전송기에 넘기지 않은 이번 예약만 해제한다.
          await redis.del(...batch.map(device => nightMark(device.token)));
          break;
        }
        // 결과 유실 뒤 재호출해도 중복되지 않게, 전송기에 넘긴 기기의 평생 표식은 유지한다.
        const items = batch.map(({ token, platform }, j) => ({
          id: String(j), token, platform, ...NIGHT_COPY[loc],
          data: { type: 'night', locale: loc, src: 'push_night' }, quiet: false, thread: 'night-feature',
        }));
        counters.unattempted -= items.length;
        const outcomes = await sendSignalPushes(items).catch(() => null);
        const failed: string[] = [];
        for (const item of items) {
          if (outcomes?.get(item.id) === 'ok') {
            counters.sent++;
            counters[item.platform === 'ios' ? 'iosSent' : 'androidSent']++;
          } else {
            counters.fail++;
            if (outcomes) failed.push(item.token);
          }
        }
        // A known failure releases its lifetime mark so a later manual call can retry it;
        // an unknown result (outcomes lost) keeps the marks to avoid a duplicate.
        if (failed.length) await redis.del(...failed.map(nightMark)).catch(() => warnings.push('night-unmark-failed'));
        if (!outcomes) { warnings.push('send-result-unavailable'); break; }
      } catch { warnings.push('night-claim-failed'); break; }
    }
    if (!counters.targets) return skip('no-targets');
    const key = `push:stats:night:${day.day}`;
    if (!await saveCampaignStats(redis, key, loc, counters).catch(() => false)) warnings.push('night-stats-failed');
    return Response.json({ locale: loc, ...counters, warnings }, { status: !counters.sent && (warnings.length || counters.fail || counters.unattempted) ? 503 : 200 });
  } catch {
    return Response.json({ error: 'night-feature-failed' }, { status: 503 });
  }
}
