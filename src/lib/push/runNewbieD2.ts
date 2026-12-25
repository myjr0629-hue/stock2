import { currentWhy, createBoardTickers, createNewbieMoveReader, newbieWhy, whyGuard, type ReadMoves } from './newbieWhy';
import type { PublicMove } from '@/services/watchlistMovePublic';
import type { Redis } from '@upstash/redis';
import { trialSwitchOn } from '@/lib/app/trialReminder';
import { PA_KEYS, paDevKey } from '@/lib/proAlerts/core';
import { etDateOf } from '@/lib/signals/calendar';
import { FLASH_KEYS } from '@/lib/signals/earningsFlash';
import { devKey, inPushBlackout, SIG_KEYS } from '@/lib/signals/plan';
import { ANN_DEV_TTL_S, ANN_KEYS } from './announce';
import { proEvidence, proHashes } from './earningsEve';
import { wideDayKey } from './earningsEveWide';
import { nextEarningsItem, newbieItem, type EarningsEvent, type NextEarnings } from './newbieD1';
import { createWideData, wideItem } from './newbieD1Wide';
import {
  d1Content, differsFromD1, newbieD2Device, newbieD2StatsKey, NEWBIE_D2_ATTEMPTS_KEY, NEWBIE_D2_SENT_KEY, NEWBIE_D2_SWITCH,
  NEWBIE_D2_SKIP_KEY, NEWBIE_D2_TYPE, type NewbieContent, type NewbieD2Device, type NewbieKind,
} from './newbieD2';
import { loadEvents, loadNextEarnings, NEWBIE_LIFETIME } from './runNewbieD1';
import type { SignalPushItem } from './sendSignal';
import { TRIAL_PUSH_KEY } from './trialPush';
import { TRIAL_PUSH_OWNER_KEY } from './trialVerify';

const RUN_CAP = 30;
const DAY_CAP = 90;
const DAY = 86400;
/** D+1 을 받은 지 20시간이 안 됐으면 다음 저녁으로 넘긴다(같은 날 두 통 금지). */
const D1_GAP_S = 20 * 3600;

// 캠페인 표식(6)·시도 수(7)와 등락 이유일 때 신호 수(4)·ET·현지 하루 표식을 함께 잡는다.
// 8 = 공지·실적 전날 7일 기록(값 'earn' = 실적 전날 · 그 밖은 오늘 자리 잡은 것만 막는다) · 9 = D+1 표식(보낸 내용) · 10 = 넓힌 실적 전날 하루 표식.
const CHECK = `
if ARGV[1] == 'live' and redis.call('GET', KEYS[1]) ~= '1' then return 'switch_off' end
if redis.call('GET', KEYS[2]) ~= ARGV[2] then return 'registration_changed' end
if redis.call('EXISTS', KEYS[11]) == 1 then return 'pro' end
if redis.call('EXISTS', KEYS[3]) == 1 then return 'trial' end
if tonumber(redis.call('GET', KEYS[4]) or '0') > 0 then return 'signal_today' end
if tonumber(redis.call('GET', KEYS[5]) or '0') > 0 then return 'flash_today' end
if redis.call('EXISTS', KEYS[6]) == 1 then return 'already_sent' end
local ann = redis.call('GET', KEYS[8])
if ann == 'earn' then return 'earn_recent' end
if ann and redis.call('PTTL', KEYS[8]) > tonumber(ARGV[6]) then return 'campaign_today' end
if redis.call('EXISTS', KEYS[10]) == 1 then return 'earn_wide_today' end
if (redis.call('GET', KEYS[9]) or '') ~= ARGV[8] then return 'd1_changed' end
if ARGV[8] ~= '' and redis.call('PTTL', KEYS[9]) > tonumber(ARGV[7]) then return 'd1_recent' end
local attempts = tonumber(redis.call('GET', KEYS[7]) or '0')
if attempts + tonumber(ARGV[3]) >= tonumber(ARGV[4]) then return 'day_cap' end
`;
const CLAIM = `
if not redis.call('SET', KEYS[6], ARGV[9], 'NX', 'EX', ARGV[5]) then return 'already_sent' end
redis.call('INCR', KEYS[7])
redis.call('EXPIRE', KEYS[7], 172800)
`;

type WideData = ReturnType<typeof createWideData>;
type Picked = { content: NewbieContent; item: SignalPushItem; why?: PublicMove };

function asD2(kind: NewbieKind, item: SignalPushItem): Picked {
  const { type: _type, src: _src, ...payload } = item.data;
  return {
    content: { kind, ticker: payload.t ?? '' },
    item: { ...item, data: { ...payload, type: NEWBIE_D2_TYPE, src: `push_newbie_d2_${kind}` } },
  };
}

/**
 * 저장된 내 종목 등락 이유가 없으면 실적 예상폭·종목 요약·마감 리포트·다음 실적 순서로 고른다.
 * 각 후보는 D+1 에 보낸 것과 종목 또는 종류가 달라야 한다(differsFromD1).
 */
export async function newbieD2Item(device: NewbieD2Device, events: EarningsEvent[] | null, data: WideData, now: number,
  d1: NewbieContent | 'unknown' | null, next?: () => Promise<NextEarnings>, moves?: ReadMoves, board?: () => Promise<string[]>): Promise<Picked | null> {
  const has = device.tickers.length > 0;
  const allowed = (kind: NewbieKind) => device.tickers.filter(ticker => differsFromD1({ kind, ticker }, d1, has));
  const reason = await newbieWhy({ ...device, tickers: allowed('move') }, moves, now);
  if (reason) return { ...asD2('move', reason.item), why: reason.why };
  if (events?.length) {
    const tickers = allowed('earn');
    const item = tickers.length ? newbieItem({ ...device, tickers }, events) : null;
    if (item) return asD2('earn', item);
  }
  if (has) {
    const tickers = allowed('move');
    const r = tickers.length ? await wideItem({ ...device, tickers, closing: false }, [], data, now) : null;
    if (r) return asD2('move', r.item);
  }
  // 담은 종목이 없으면 장마감 리포트보다 먼저 «오늘 크게 움직인 종목과 이유» — D+1 과 같은 규칙
  if (board && !has) {
    const tickers = (await board()).filter(ticker => differsFromD1({ kind: 'move', ticker }, d1, has));
    const top = await newbieWhy({ ...device, tickers }, moves, now);
    if (top) return { ...asD2('move', top.item), why: top.why };
  }
  if (device.closing && differsFromD1({ kind: 'close', ticker: '' }, d1, has)) {
    const r = await wideItem({ ...device, tickers: [] }, [], data, now);
    if (r) return asD2('close', r.item);
  }
  // ★12/22 보낼 내용이 없으면 다음 실적 한 종목 — D+1 에 같은 종목 실적을 보냈으면 건너뛴다
  const card = next ? await next() : null;
  if (card && differsFromD1({ kind: 'earn', ticker: card.ticker }, d1, true)) {
    const item = nextEarningsItem(device, card);
    if (item) return asD2('earn', item);
  }
  return null;
}

const runtime = {
  now: Date.now,
  events: loadEvents,
  card: loadNextEarnings,
  send: async (item: SignalPushItem) => (await (await import('./sendSignal')).sendSignalPushes([item])).get(item.id),
};
type Deps = Omit<typeof runtime, 'card'> & { moves?: ReadMoves; board?: () => Promise<string[]>; card?: typeof loadNextEarnings; wideData?: typeof createWideData; until?: number };

export async function runNewbieD2(redis: Redis, dry: boolean, deps: Deps = { ...runtime, moves: createNewbieMoveReader(), board: createBoardTickers() }) {
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] || 0) + 1; };
  const preview: Array<{ locale: string; kind: string; ticker: string; title: string }> = [];
  const result = { on: false, candidates: 0, wouldSend: 0, sent: 0, skipped, preview };
  try { result.on = trialSwitchOn(await redis.get(NEWBIE_D2_SWITCH)); } catch { skip('switch_unavailable'); }
  if (!result.on && !dry) return result;

  const start = deps.now();
  const day = etDateOf(start);
  const moves = deps.moves;
  if (inPushBlackout(start)) { skip('blackout'); return result; }
  const data = (deps.wideData ?? createWideData)(day);
  let events: EarningsEvent[] | null | undefined;
  let nextRead: Promise<NextEarnings> | undefined;
  const next = deps.card && (() => nextRead ??= deps.card!(start).catch(() => null));
  const statsKey = newbieD2StatsKey(day);
  const tokens = await redis.smembers<string[]>(ANN_KEYS.tokens);
  const late = () => deps.until !== undefined && deps.now() > deps.until;

  for (let i = 0; i < tokens.length; i += 100) {
    if (late()) { skip('time_up'); return result; }
    const batch = tokens.slice(i, i + 100);
    const rows = await redis.mget<unknown[]>(...batch.flatMap(t => [
      ANN_KEYS.token(t), TRIAL_PUSH_KEY(t), PA_KEYS.rec(paDevKey(t)), `push:newbie:d1:sent:${devKey(t)}`, NEWBIE_D2_SKIP_KEY(devKey(t)),
    ]));
    type Candidate = { device: NewbieD2Device; raw: unknown; d1Raw: unknown; uidHash?: string };
    const eligible: Candidate[] = [];
    for (const [j, token] of batch.entries()) {
      const [raw, trialRaw, alertRaw, d1Raw, skipD2] = rows.slice(j * 5, j * 5 + 5);
      const now = deps.now();
      if (etDateOf(now) !== day) { skip('day_changed'); return result; }
      const device = newbieD2Device(token, raw, now);
      if (typeof device === 'string') { skip(device); continue; }
      // PRO·검증 체험은 실적 전날 푸시와 같은 증빙(체험 기록 · 가격 알림 proUntil · 고객별 PRO)으로 뺀다.
      const proof = proEvidence(token, trialRaw, alertRaw, now);
      if (skipD2 != null || proof.pro) { skip('pro'); continue; }
      eligible.push({ device, raw, d1Raw, uidHash: proof.uidHash });
    }
    const pro = eligible.some(c => c.uidHash) ? await proHashes(redis, eligible, start) : new Set<string>();
    for (const { device, raw, d1Raw, uidHash } of eligible) {
      if (uidHash && pro.has(uidHash)) { skip('pro'); continue; }
      result.candidates++;
      if (result.wouldSend >= RUN_CAP) { skip('run_cap'); continue; }
      if (late()) { skip('time_up'); return result; }
      if (events === undefined) events = await deps.events(start, false, 'd2').catch(() => null);
      const d1 = d1Content(d1Raw);
      const picked = await newbieD2Item(device, events, data, deps.now(), d1, next, moves, deps.board).catch(() => null);
      if (!picked) { skip(d1 ? 'no_new_content' : 'no_data'); continue; }
      const { token, dev } = device;
      const keys = [NEWBIE_D2_SWITCH, ANN_KEYS.token(token), TRIAL_PUSH_OWNER_KEY(token), SIG_KEYS.cap(day, dev), FLASH_KEYS.cap(day, dev),
        NEWBIE_D2_SENT_KEY(dev), NEWBIE_D2_ATTEMPTS_KEY(day), ANN_KEYS.dev(dev), `push:newbie:d1:sent:${dev}`, wideDayKey(day, dev), NEWBIE_D2_SKIP_KEY(dev)];
      const claimAt = deps.now();
      if (picked.why) {
        const eligible = newbieD2Device(token, raw, claimAt);
        if (typeof eligible === 'string') { skip(eligible); continue; }
        if (etDateOf(claimAt) !== day || !currentWhy(picked.why, claimAt)) { skip('no_data'); continue; }
      }
      const guard = picked.why && whyGuard(keys, device, claimAt);
      const check = CHECK + (guard?.check ?? '');
      const registration = typeof raw === 'string' ? raw : JSON.stringify(raw);
      const mark = `${picked.content.kind}:${picked.content.ticker}`;
      const args = [dry ? 'dry' : 'live', registration, dry ? result.wouldSend : 0, DAY_CAP, NEWBIE_LIFETIME,
        (ANN_DEV_TTL_S - DAY) * 1000, (NEWBIE_LIFETIME - D1_GAP_S) * 1000, d1Raw == null ? '' : String(d1Raw), mark];
      const reason = dry
        ? await redis.evalRo<(string | number)[], string>(check + "return 'ready'", keys, args)
        : await redis.eval<(string | number)[], string>(check + CLAIM + (guard?.claim ?? '') + "return 'ready'", keys, args);
      if (reason !== 'ready') { skip(reason); continue; }
      result.wouldSend++;
      if (dry) {
        preview.push({ locale: device.locale, kind: picked.content.kind, ticker: picked.content.ticker, title: picked.item.title });
        continue;
      }
      const outcome = await deps.send(picked.item).catch(() => 'fail');
      const field = outcome === 'ok' ? 'sent' : outcome === 'dead' ? 'dead' : 'fail';
      if (field === 'sent') result.sent++;
      // 통계 쓰기 실패가 회차를 멈추지 않게(D+1 과 같은 규칙).
      const stats = redis.multi().hincrby(statsKey, field, 1);
      if (field === 'sent') stats.hincrby(statsKey, `sent_${picked.content.kind}`, 1);
      await stats.expire(statsKey, 60 * DAY).exec().catch(() => { skip('stats_write_failed'); });
    }
  }
  return result;
}
