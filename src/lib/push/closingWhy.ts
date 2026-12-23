import { randomUUID } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import { devKey, sanitizeTickers, sanitizeTz, whyDayKeys, type TokenRecordLike } from '@/lib/signals/plan';
import { SIG_CFG, type Loc, type SignalDevice } from '@/lib/signals/types';
import type { SignalPushCopy } from '@/lib/signals/copy';
import type { PublicMove } from '@/services/watchlistMovePublic';

type Mode = 'off' | 'half' | 'all';
type Arm = 'why' | 'control';
export type ClosingRecord = Pick<SignalDevice, 'token' | 'platform' | 'locale'> & { data: TokenRecordLike | null };
type Example = SignalPushCopy & { ticker: string };
export interface ClosingSummary {
  mode: Mode;
  split: 'half' | 'all';
  why: { targets: number; sent: number };
  control: { targets: number; sent: number };
  skipped: Record<string, number>;
  examples?: Record<Loc, Example[]>;
}
// 재배포 없이 바로 끌 수 있게 저장소에서 읽는다. 값이 없거나 읽지 못하거나 늦으면 꺼짐(지금 문장 그대로).
export const CLOSING_WHY_SWITCH = 'closing-why:mode';
export async function closingMode(): Promise<Mode> {
  try {
    const { getFromCache } = await import('@/services/redisClient');
    const mode = await bounded(getFromCache<unknown>(CLOSING_WHY_SWITCH), 1500);
    return mode === 'half' || mode === 'all' ? mode : 'off';
  } catch { return 'off'; }
}

// 하루 표식은 신호와 같은 저장소에 둔다. 대조군도 같은 순간의 표식으로 판정하되 쓰지 않는다.
// 늦게 도착한 요청은 선점하지 않고, 같은 요청의 재시도만 자기 표식을 재사용한다.
const claim = `
local t = redis.call('TIME')
if t[1] * 1000 + math.floor(t[2] / 1000) >= tonumber(ARGV[2]) then return {} end
local result, first = {}, 1
for i = 3, #ARGV do
  local n = tonumber(ARGV[i])
  local count = n
  if n < 0 then count = -n end
  local last = first + count - 1
  local eligible = 1
  for j = first, last do
    local v = redis.call('GET', KEYS[j])
    if v and v ~= ARGV[1] then eligible = 0 end
  end
  if eligible == 1 and n > 0 then
    for j = first, last do redis.call('SET', KEYS[j], ARGV[1], 'EX', ${SIG_CFG.dedupeTtlSec}) end
  end
  result[i - 2] = eligible
  first = last + 1
end
return result`;
const release = `
for _, k in ipairs(KEYS) do
  if redis.call('GET', k) == ARGV[1] then redis.call('DEL', k) end
end
return 1`;

const PREPARE_MS = 2000;
const timeout = new Error('closing deadline');
async function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeout), ms);
    })]);
  } finally { clearTimeout(timer); }
}

type Picked = { device: SignalDevice; arm: Arm; keys: string[]; example: Example; until: number };
async function candidates(records: ClosingRecord[], day: string, summary: ClosingSummary, deadline: number) {
  const [{ readMoves }, { moveDirection }, { fitWhyBody, moveSession }, { pushCopyOf }, { etDateOf }] = await Promise.all([
    import('@/services/watchlistMovePublic'), import('@/lib/ai/watchlistMove'), import('@/lib/signals/why'),
    import('@/lib/signals/copy'), import('@/lib/signals/calendar'),
  ]);
  const skip = (reason: string) => { summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1; };
  const devices: SignalDevice[] = [];
  for (const { token, platform, locale, data } of records) {
    if (Date.now() >= deadline) throw timeout;
    const tickers = sanitizeTickers(data?.watchlist?.t);
    if (!tickers?.length || (data?.app && data.app !== 'signum')) { skip('no_watchlist'); continue; }
    devices.push({ token, dev: devKey(token), platform, locale, tickers, tz: sanitizeTz(data?.tz) });
  }
  const tickers = [...new Set(devices.flatMap(d => d.tickers))];
  const moves: Record<string, PublicMove> = {};
  const start = Date.now();
  if (day !== etDateOf(start) || moveSession(start) !== 'closed') {
    if (devices.length) summary.skipped.outside_close = devices.length;
    return [];
  }
  // 프록시 URL 길이를 제한하고, 한 묶음이라도 실패하면 선점 전에 전체를 포기한다.
  for (let i = 0; i < tickers.length; i += 400) {
    if (Date.now() >= deadline) throw timeout;
    const reads = [];
    for (let j = i; j < i + 400 && j < tickers.length; j += 100) reads.push(readMoves(tickers.slice(j, j + 100), start, true));
    Object.assign(moves, ...await Promise.all(reads));
  }
  const now = Date.now();
  const picks: Picked[] = [];
  for (const device of devices) {
    if (Date.now() >= deadline) throw timeout;
    const { locale, tickers } = device;
    let reason = 'no_move';
    let best: PublicMove | undefined;
    let line = '';
    for (const ticker of tickers) {
      const m = moves[ticker];
      if (!m) continue;
      if (m.ticker !== ticker || m.date !== day || m.session !== 'closed' || !Number.isFinite(m.at) || m.at > now
          || !Number.isFinite(m.until) || m.until <= now) { reason = 'stale'; continue; }
      if (!Number.isFinite(m.change) || Math.abs(m.change) < 1) { reason = 'below_threshold'; continue; }
      if (best && Math.abs(best.change) >= Math.abs(m.change)) continue;
      const headline = m.sources?.[0]?.title;
      if (typeof headline !== 'string' || !headline || (m.cause !== 'company' && m.cause !== 'sector')
          || !moveDirection(ticker, headline, m.change, m.cause)) { reason = 'direction'; continue; }
      const body = fitWhyBody(m.text?.[locale] ?? '', locale, m.change);
      if (!body) { reason = 'copy'; continue; }
      best = m;
      line = body;
    }
    if (!best) { skip(reason); continue; }
    const { ticker, change, session, at, until } = best;
    const copy = pushCopyOf({
      ticker, event: 'move_why', key: day, asOfDate: day, asOfMs: at, score: Math.abs(change),
      facts: { kind: 'move_why', session, change, text: { [locale]: line }, sectorHeadline: null },
    }, locale);
    const arm = summary.split === 'all' || parseInt(device.dev[0], 16) < 8 ? 'why' : 'control';
    picks.push({ device, arm, example: { ticker, ...copy }, keys: whyDayKeys(device, day, now), until });
  }
  return picks;
}

export async function prepareClosingWhy(redis: Redis, records: ClosingRecord[], day: string, mode: Mode, dry: boolean, whyDeadline = Infinity) {
  const summary: ClosingSummary = {
    mode, split: mode === 'all' ? 'all' : 'half', why: { targets: 0, sent: 0 }, control: { targets: 0, sent: 0 },
    skipped: {}, ...(dry ? { examples: { ko: [], ja: [], en: [] } } : {}),
  };
  const selected = new Map<string, Picked>();
  const pending = new Map<string, string[]>();
  const owner = randomUUID();
  async function rollback() {
    if (!pending.size) return;
    try { await bounded(redis.eval(release, [...pending.values()].flat(), [owner]), 350); }
    catch { /* 표식 정리 실패도 마감 발송을 막지 않는다. */ }
  }
  try {
    const deadline = Math.min(whyDeadline, Date.now() + PREPARE_MS);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw timeout;
    const picks = !dry && mode === 'off' ? [] : await bounded(candidates(records, day, summary, deadline), remaining);
    if (picks.length) {
      const keys = picks.flatMap(p => p.keys);
      const end = Math.min(deadline, ...picks.map(p => p.until));
      if (Date.now() >= end) throw timeout;
      let eligible: number[];
      if (dry) {
        const vals = await bounded(redis.mget(...keys), end - Date.now());
        if (vals.length !== keys.length) throw Error();
        const marked = new Set(keys.filter((_, i) => vals[i] != null));
        eligible = picks.map(p => p.keys.some(k => marked.has(k)) ? 0 : 1);
      } else {
        for (const p of picks) if (p.arm === 'why') pending.set(p.device.token, p.keys);
        // 양수는 선점할 키 개수, 음수는 대조군에서 존재 여부만 확인할 키 개수다.
        const sizes = picks.map(p => p.arm === 'why' ? p.keys.length : -p.keys.length);
        eligible = await bounded(redis.eval<(string | number)[], number[]>(claim, keys, [owner, end, ...sizes]), end - Date.now());
      }
      if (Date.now() >= end) throw timeout;
      if (eligible.length !== picks.length || eligible.some(v => v !== 0 && v !== 1)) throw Error();
      picks.forEach((p, i) => {
        const { token, locale } = p.device;
        if (!eligible[i]) {
          pending.delete(token);
          summary.skipped.why_cap = (summary.skipped.why_cap ?? 0) + 1;
          return;
        }
        summary[p.arm].targets++;
        selected.set(token, p);
        const examples = summary.examples?.[locale];
        if (examples && examples.length < 3 && !examples.some(x => x.ticker === p.example.ticker)) examples.push(p.example);
      });
    }
  } catch (err) {
    await rollback();
    pending.clear();
    selected.clear();
    summary.skipped = { [err === timeout ? 'timeout' : 'unavailable']: records.length };
  }
  return {
    summary, selected, rollback,
    accepted(token: string) {
      const pick = selected.get(token);
      if (pick) summary[pick.arm].sent++;
      pending.delete(token);
    },
  };
}
