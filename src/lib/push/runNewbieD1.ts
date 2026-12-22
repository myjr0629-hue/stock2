import type { Redis } from '@upstash/redis';
import { trialSwitchOn } from '@/lib/app/trialReminder';
import { etDateOf } from '@/lib/signals/calendar';
import { FLASH_KEYS } from '@/lib/signals/earningsFlash';
import { SIG_KEYS } from '@/lib/signals/plan';
import { ANN_KEYS } from './announce';
import { newbieDevice, newbieItem, upcomingEvents, nextEarningsItem, type NextEarnings } from './newbieD1';
import { newbieD1Mark, NEWBIE_D2_SENT_KEY } from './newbieD2';
import { createWideData, wideItem } from './newbieD1Wide';
import type { SignalDevice } from '@/lib/signals/types';
import type { SignalPushItem } from './sendSignal';
import { TRIAL_PUSH_OWNER_KEY } from './trialVerify';

const SWITCH = 'newbie-d1-push:on';
const WIDE_SWITCH = 'newbie-d1-wide:on';
const RUN_CAP = 10;
const DAY_CAP = 30;
// 기기당 평생 1회 — 등록 해제·재등록으로 firstSeenAt 이 새로 생겨도 다시 보내지 않게 표식을 길게 둔다(관문 12100216 ①).
export const NEWBIE_LIFETIME = 400 * 86400;

// KEYS 1–5 and 8–10 are read only. Only this campaign's
// marker and attempts counter (6–7) are written, atomically, before delivery.
// The marker value records what was sent (`r{rank}:{ticker}`) so the D+2 push can pick different content.
const CHECK = `
if ARGV[1] == 'live' and redis.call('GET', KEYS[1]) ~= '1' then return 'switch_off' end
if redis.call('GET', KEYS[2]) ~= ARGV[2] then return 'registration_changed' end
if redis.call('EXISTS', KEYS[3]) == 1 then return 'trial' end
if tonumber(redis.call('GET', KEYS[4]) or '0') > 0 then return 'signal_today' end
if tonumber(redis.call('GET', KEYS[5]) or '0') > 0 then return 'flash_today' end
if redis.call('EXISTS', KEYS[6]) == 1 then return 'already_sent' end
if redis.call('GET', KEYS[8]) == 'earn' then return 'earn_recent' end
if redis.call('EXISTS', KEYS[9]) == 1 then return 'd2_sent' end
local attempts = tonumber(redis.call('GET', KEYS[7]) or '0')
if attempts + tonumber(ARGV[3]) >= tonumber(ARGV[4]) then return 'day_cap' end
`;
const CLAIM = `
if not redis.call('SET', KEYS[6], ARGV[6], 'NX', 'EX', ARGV[5]) then return 'already_sent' end
redis.call('INCR', KEYS[7])
redis.call('EXPIRE', KEYS[7], 172800)
return 'ready'
`;

export async function loadEvents(now: number, wide: boolean, campaign: 'd1' | 'd2' = 'd1') {
  const [calendar, { readImpliedPack }, { getFromCache }] = await Promise.all([
    import('@/services/earningsCalendarService'), import('@/services/earningsImpliedService'), import('@/services/redisClient'),
  ]);
  type Calendar = import('@/services/earningsCalendarService').EarningsCalendarPayload;
  const [snapshot, pack] = await Promise.all([
    getFromCache<Calendar>(calendar.EARNINGS_CALENDAR_CACHE_KEY).then(v => v ?? getFromCache<Calendar>(calendar.EARNINGS_CALENDAR_LAST_GOOD_KEY)),
    readImpliedPack(),
  ]);
  if (!snapshot?.ok) return wide ? null : [];
  if (campaign === 'd1' && !pack && !wide) return [];
  const rows = calendar.withConfirmedDates(snapshot).rows;
  if (campaign === 'd1') return upcomingEvents(rows, pack, now, wide);
  const { readFrozenExpected } = await import('@/services/frozenExpectedService');
  const today = etDateOf(now);
  const frozen = await readFrozenExpected(rows.filter(r => r.date > today), now, { pack, persist: false });
  return upcomingEvents(rows, pack, now, wide, frozen);
}

export const loadNextEarnings = async (now: number): Promise<NextEarnings> =>
  (await (await import('@/services/oneStockCard')).readOneStockCard(now)).card;

const runtime = {
  now: Date.now,
  events: loadEvents,
  card: loadNextEarnings,
  send: async (item: SignalPushItem) => (await (await import('./sendSignal')).sendSignalPushes([item])).get(item.id),
};

export async function runNewbieD1(redis: Redis, dry: boolean, deps: Omit<typeof runtime, 'card'> & { card?: typeof loadNextEarnings; wideData?: typeof createWideData } = runtime) {
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] || 0) + 1; };
  const preview: Array<{ locale: string; ticker: string; title: string }> = [];
  const result = { on: false, candidates: 0, wouldSend: 0, skipped, preview };
  try { result.on = trialSwitchOn(await redis.get(SWITCH)); } catch { skip('switch_unavailable'); }
  if (!result.on && !dry) return result;

  const start = deps.now();
  const day = etDateOf(start);
  const wide = trialSwitchOn(await redis.get(WIDE_SWITCH).catch(() => null));
  const data = wide ? (deps.wideData ?? createWideData)(day) : null;
  const dayCap = wide ? 60 : DAY_CAP;
  const [events, tokens] = await Promise.all([deps.events(start, wide), redis.smembers<string[]>('push:token_list')]);
  const statsKey = `push:stats:newbie:${day}`;
  let next: Promise<NextEarnings> | undefined;
  type Candidate = { device: SignalDevice & { closing: boolean }; raw: unknown; item: SignalPushItem; rank: number };
  const ranked: Candidate[] = [];
  async function deliver({ device, raw, item, rank }: Candidate) {
    if (result.wouldSend >= RUN_CAP) { skip('run_cap'); return; }
    const { token } = device;
    if (wide) {
      // 전체 후보를 판정하는 동안 체결·AI 해석 또는 기기의 발송 가능 시간이 지날 수 있다.
      if (rank === 3 && data) {
        const fresh = await wideItem(device, [], data, deps.now()).catch(() => null);
        if (!fresh) { skip('no_data'); return; }
        item = fresh.item;
        rank = fresh.rank;
      }
      const claimAt = deps.now();
      if (etDateOf(claimAt) !== day) { skip('day_changed'); return; }
      const eligible = newbieDevice(token, raw, claimAt, true);
      if (typeof eligible === 'string') { skip(eligible); return; }
    }
    const guardKeys = [SWITCH, `push:tokens:${token}`, TRIAL_PUSH_OWNER_KEY(token), SIG_KEYS.cap(day, device.dev),
      FLASH_KEYS.cap(day, device.dev), `push:newbie:d1:sent:${device.dev}`, `push:newbie:d1:attempts:${day}`,
      ANN_KEYS.dev(device.dev), NEWBIE_D2_SENT_KEY(device.dev)];
    let check = CHECK;
    if (wide) {
      guardKeys.push(WIDE_SWITCH);
      check = "if redis.call('GET', KEYS[10]) ~= '1' then return 'wide_off' end\n" + check;
    }
    const registration = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const reason = dry
      ? await redis.evalRo<(string | number)[], string>(check + "return 'ready'", guardKeys, ['dry', registration, result.wouldSend, dayCap])
      : await redis.eval<(string | number)[], string>(check + CLAIM, guardKeys, ['live', registration, 0, dayCap, NEWBIE_LIFETIME, newbieD1Mark(rank, item.data.t)]);
    if (reason !== 'ready') { skip(reason); return; }
    result.wouldSend++;
    if (dry) {
      preview.push({ locale: device.locale, ticker: item.data.t ?? '', title: item.title });
      return;
    }
    const outcome = await deps.send(item).catch(() => 'fail');
    const field = outcome === 'ok' ? 'sent' : outcome === 'dead' ? 'dead' : 'fail';
    // 통계 쓰기 실패가 회차를 멈추지 않게(관문 12100216 ⑥).
    const stats = redis.multi().hincrby(statsKey, field, 1);
    if (wide && field === 'sent') stats.hincrby(statsKey, `sent_d1r${rank}`, 1);
    await stats.expire(statsKey, 60 * 86400).exec().catch(() => { skip('stats_write_failed'); });
  }

  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const keys = batch.map(token => `push:tokens:${token}`);
    const records = await redis.mget(...keys);
    for (const [j, token] of batch.entries()) {
      const now = deps.now();
      if (etDateOf(now) !== day) { skip('day_changed'); return result; }
      const raw = records[j];
      const device = newbieDevice(token, raw, now, wide);
      if (typeof device === 'string') { skip(device); continue; }
      result.candidates++;
      let item: SignalPushItem | null = newbieItem(device, events ?? []);
      let rank = 1;
      if (!item && data && (events || !device.tickers.length)) {
        const fallback = await wideItem(device, events ?? [], data, now).catch(() => null);
        if (fallback) { item = fallback.item; rank = fallback.rank; }
      }
      // 주말~월요일 마감 전처럼 장마감 리포트도 없는 때 — 다음 실적 한 종목(5순위)
      if (!item && data && deps.card) {
        item = nextEarningsItem(device, await (next ??= deps.card(now).catch(() => null)));
        rank = 5;
      }
      if (!item) { skip('no_data'); continue; }
      const candidate = { device, raw, rank, item };
      if (wide) ranked.push(candidate);
      else await deliver(candidate);
    }
  }

  for (const candidate of ranked.sort((a, b) => a.rank - b.rank)) {
    await deliver(candidate);
  }
  return result;
}
