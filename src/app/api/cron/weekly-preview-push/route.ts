import { randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';
import { PUSH_LOCALES, type PushLocale } from '@/lib/push/aiLine';
import { planPush } from '@/lib/push/send';
import { sendSignalPushes, type SignalPushItem } from '@/lib/push/sendSignal';
import { nextPreviewWeek, weeklyAheadKey, weeklyPayload, weeklyStockSentKey } from '@/lib/push/weeklyPreview';
import { alertWeeklySkips, weeklySkipSummary } from '@/lib/push/weeklyPreviewAlert';
import { addDaysYmd } from '@/lib/earningsWeek';
import { devKey } from '@/lib/signals/plan';
import { ANN_KEYS } from '@/lib/push/announce';
import { saveCampaignStats, type FailReasons } from '@/lib/push/campaignStats';
import { getAuthoritativeCache } from '@/services/redisClient';
import { readWeeklyStocks } from '@/services/weeklyPreviewStocks';
import { weekdayOfYmd } from '@/lib/earningsWeek';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const BATCH_SIZE = 20;
const MARK_RETRIES = 3;
const FINISH_RESERVE_MS = 10_000;
const BATCH_ALLOWANCE_MS = 45_000;

const acquire = `
  if redis.call('exists', KEYS[1]) == 1 then return 'already-sent' end
  if redis.call('set', KEYS[2], ARGV[1], 'NX', 'EX', 900) then return 'acquired' end
  return 'in-progress'`;
const release = `
  if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
  return 0`;

async function markWeeklyDone(redis: Redis, key: string) {
  for (let attempt = 0; attempt <= MARK_RETRIES; attempt++) {
    try {
      if (await redis.set(key, '1', { ex: 14 * 86400 }) === 'OK') return true;
    } catch { /* 동일한 주·언어 키를 같은 값으로 재시도한다. */ }
  }
  return false;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const secret = process.env.CRON_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret ||
      (request.headers.get('authorization') !== `Bearer ${secret}` && params.get('secret') !== secret))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dry = params.get('dry') === '1';
  const locale = params.get('locale') as PushLocale | null;
  if (locale === null ? !dry : !PUSH_LOCALES.includes(locale)) {
    return Response.json({ error: 'expected locale ko, ja or en' }, { status: 400 });
  }

  const now = Date.now();
  const week = nextPreviewWeek(now);
  const flag = await getAuthoritativeCache('weekly-push:on').catch(() => null);
  const on = !!flag?.ok && (flag.value === 1 || flag.value === '1');
  const base = { dry, on, week: week.start };
  const skip = (reason: string) => Response.json({ ...base, locale, skipped: true, sent: 0, reason });
  if (!dry && !on) return skip('switch-off');
  if (!dry && weekdayOfYmd(week.today) !== 0) return skip('not-sunday-et');

  try {
    let stocks = await readWeeklyStocks(week, now);
    let ahead: string | null = null;
    if (stocks.length < 2) {
      // ★12/20 실적 없는 주(연말) — 4주 안 «2종목 이상 발표 예정» 첫 주로 대체(먼 주는 엄격 판정). 이미 «다가오는»으로 보낸 발표는 다시 고르지 않는다.
      const history = Redis.fromEnv();
      const fresh = await readWeeklyStocks(week, now, true, {
        through: addDaysYmd(week.end, 28), clock: Date.now, min: 2, confirmedOnly: true,
        async eligible(events) {
          const seen = await history.mget<unknown[]>(...events.map(s => weeklyAheadKey(s.ticker, s.date)));
          // 같은 주 다른 언어는 허용한다. 구형 값 '1'은 발송 주를 알 수 없어 제외한다.
          return seen.map(value => !value || String(value) === week.start);
        },
      }).catch(() => []);
      if (fresh.length >= 2) {
        stocks = fresh;
        ahead = fresh.map(s => s.date).sort()[0];
      }
    }
    if (!dry && stocks.length < 2) return skip('insufficient-stocks');
    const { targets } = await planPush('morning', now);
    const redis = Redis.fromEnv();
    // 실적 전날 푸시의 7일 제한만 적용한다. 일반 모닝·마감 계획은 바꾸지 않는다.
    // 주당 한 번인 경보에는 단일 언어 미리보기 요청에서도 세 언어를 모두 집계한다.
    const locales = dry ? PUSH_LOCALES : [locale!];
    const count = (loc: PushLocale) => targets.ios[loc].length + targets.android[loc].length;
    const planned = dry ? locales.map(locale => ({ locale, targets: count(locale) })) : [];
    for (const loc of locales) {
      for (const platform of ['ios', 'android'] as const) {
        const tokens = targets[platform][loc];
        const eligible: string[] = [];
        for (let i = 0; i < tokens.length; i += 100) {
          const batch = tokens.slice(i, i + 100);
          const marks = await redis.mget<unknown[]>(...batch.map(token => ANN_KEYS.dev(devKey(token))));
          eligible.push(...batch.filter((_, j) => marks[j] !== 'earn'));
        }
        targets[platform][loc] = eligible;
      }
    }
    if (dry) {
      const previews = Object.fromEntries((locale ? [locale] : locales).map(loc => [
        loc, { targets: count(loc), payload: weeklyPayload(loc, week, stocks, ahead), reason: stocks.length < 2 ? 'insufficient-stocks' : null, ahead },
      ]));
      const skipSummary = weeklySkipSummary(planned.map(r => ({ ...r, eligible: count(r.locale) })), stocks.length < 2);
      const alert = await alertWeeklySkips(redis, week.start, skipSummary).catch(() => 'failed');
      if (alert === 'failed') console.error('[weekly-preview] skip-alert-failed', week.start);
      return Response.json({ ...base, stocks, previews, skipSummary, alert }, { status: alert === 'failed' ? 503 : 200 });
    }

    // Live requests require one locale. Reserve only after all read-only preparation succeeds.
    const loc = locale!;
    const payload = weeklyPayload(loc, week, stocks, ahead)!;
    const items: SignalPushItem[] = [];
    for (const platform of ['ios', 'android'] as const) {
      for (const token of targets[platform][loc]) {
        items.push({ id: String(items.length), token, platform, title: payload.title, body: payload.body,
          data: { type: 'weekly', locale: loc, path: payload.path, src: 'push_weekly' }, quiet: false, thread: 'weekly-preview' });
      }
    }
    if (!items.length) return skip('no-targets');
    const doneKey = `push:sent:weekly:${week.start}:${loc}`;
    const lockKey = `push:lock:weekly:${week.start}:${loc}`;
    const owner = randomUUID();
    const claim = await redis.eval(acquire, [doneKey, lockKey], [owner]);
    if (claim === 'already-sent' || claim === 'in-progress') return skip(claim);
    if (claim !== 'acquired') throw Error('weekly lock unavailable');

    let sent = 0, attempted = 0, marked = false;
    let aheadRecorded = false;
    const warnings: string[] = [];
    const platformSent = { ios: 0, android: 0 };
    const failReasons: FailReasons = { ios: {}, android: {} };
    try {
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        if (Date.now() + BATCH_ALLOWANCE_MS + FINISH_RESERVE_MS > now + maxDuration * 1000) break;
        const batch = items.slice(i, i + BATCH_SIZE);
        // 개별 전송기는 실패 상태를 돌려준다. 묶음 예외면 남은 대상은 미시도로 보고한다.
        const outcomes = await sendSignalPushes(batch).catch(() => null);
        attempted += batch.length;
        for (const item of batch) {
          const status = outcomes?.get(item.id);
          if (status === 'ok') continue;
          const reason = !outcomes ? 'batch-error' : status === 'dead' || status === 'fail' ? status : 'other';
          const counts = failReasons[item.platform];
          counts[reason] = (counts[reason] ?? 0) + 1;
        }
        if (!outcomes) break;
        const delivered = batch.filter(item => outcomes.get(item.id) === 'ok');
        sent += delivered.length;
        for (const item of delivered) platformSent[item.platform]++;
        // 첫 성공 묶음 직후 고정한다. 다음 묶음·통계가 실패해도 이미 받은 기기에 다시 보내지 않는다.
        if (sent && !marked) {
          marked = await markWeeklyDone(redis, doneKey);
          if (!marked) {
            warnings.push('weekly-mark-failed');
            console.error('[weekly-preview] weekly-mark-failed', week.start, loc, sent);
          }
        }
        if (delivered.length) {
          try {
            const history = redis.pipeline();
            for (const item of delivered) {
              const dev = devKey(item.token);
              for (const stock of stocks) history.set(weeklyStockSentKey(dev, stock.ticker, stock.date), '1', { ex: 14 * 86400 });
            }
            // 첫 성공 묶음에서만 전역 이력을 쓴다. 파이프라인이 실패하면 다음 성공 묶음에서 다시 시도한다.
            if (ahead && !aheadRecorded) {
              for (const stock of stocks) history.set(weeklyAheadKey(stock.ticker, stock.date), week.start, { ex: 40 * 86400 });
            }
            await history.exec();
            if (ahead) aheadRecorded = true;
          } catch {
            if (!warnings.includes('weekly-history-failed')) warnings.push('weekly-history-failed');
          }
          if (!marked) break;
        }
      }

      const fail = attempted - sent;
      const unattempted = items.length - attempted;
      const key = `push:stats:weekly:${week.today}`;
      const counters = { targets: items.length, sent, fail, unattempted, iosSent: platformSent.ios, androidSent: platformSent.android };
      if (!await saveCampaignStats(redis, key, loc, counters, failReasons).catch(() => false)) warnings.push('weekly-stats-failed');
      return Response.json({ ...base, locale: loc, targets: items.length, sent, fail, failReasons, unattempted, warnings }, { status: sent ? 200 : 503 });
    } finally {
      // 표식 미저장은 TTL까지 잠금을 보존한다. 해제 실패도 전송 결과를 뒤집지 않는다.
      if (!sent || marked) await redis.eval(release, [lockKey], [owner]).catch(() => {
        console.error('[weekly-preview] weekly-lock-release-failed', week.start, loc);
      });
    }
  } catch {
    return Response.json({ ...base, locale, error: 'weekly-preview-failed' }, { status: 503 });
  }
}
