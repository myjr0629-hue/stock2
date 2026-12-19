import type { Redis } from '@upstash/redis';
import { EARN_SRC, EARN_TYPE } from '@/lib/app/earnPush';
import { reportDate } from '@/lib/app/reportLink';
import { stockReleaseAt } from '@/lib/app/watchlistInsights';
import { impliedPctText } from '@/lib/earnings/earningsImplied';
import { addDaysYmd, weekdayOfYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { PA_KEYS, paDevKey, validToken } from '@/lib/proAlerts/core';
import { FLASH_KEYS } from '@/lib/signals/earningsFlash';
import { devKey, inPushBlackout, sanitizeTickers, SIG_KEYS } from '@/lib/signals/plan';
import { TICKER_RE, type Platform } from '@/lib/signals/types';
import { ANN_DEV_TTL_S, ANN_KEYS } from './announce';
import { bfTimeZone } from './bfPush';
import { earnCopy, evening, proEvidence, proHashes } from './earningsEve';
import { parseRecord, wantsPush, type PushTokenRecord } from './prefs';
import { promoKoreaRecipient, toPromoLoc, type PromoLoc } from './promoConsent';
import { NEWBIE_LIFETIME } from './runNewbieD1';
import type { SignalPushItem, SendOutcome } from './sendSignal';
import { TRIAL_PUSH_KEY } from './trialPush';

/**
 * 넓힌 실적 전날 푸시(2026-12-20, LEVERS §3위) — 기존 earn-eve 는 «한 종목 카드 + 혜택 동의 + 하루 이상 미실행»이라 15일 13건.
 * 스위치 earnings-eve-wide:on(Upstash, 기존 earn-eve-push:on 과 같은 저장소·없음/읽기 실패 = 꺼짐)일 때만,
 * 내일 발표 종목 중 푸시 대상 기기 관심 종목 수가 가장 많은 «발표일당 한 종목»(최소 3기기)을
 * 주간 미리보기와 같은 동의(알림 켜짐·모닝 토글·시스템 권한) 대상 중 PRO·검증 체험이 아닌 기기에 보낸다.
 * 한국 수신자는 기존 실적 전날 문구와 같은 «(광고)» 문구라 혜택 알림 명시 동의(promo=true)만, 그 밖은 명시 철회(promo=false)만 뺀다.
 * 현지 19시대(기존 evening)·차단 시간·기기당 ET 하루 1통·ET 주 2통·기존 D-1/실적 전날/당일 신호·공지·신규 D+1 기록을 지킨다.
 */
export const EARN_WIDE_SWITCH = 'earnings-eve-wide:on';
export const earnWideStatsKey = (day: string) => `push:stats:earn-wide:${day}`;
export const WIDE_MIN_WATCHERS = 3;
export const WIDE_WEEK_CAP = 2;
export const widePickKey = (date: string) => `push:earn:wide:pick:${date}`;
export const wideSentKey = (ticker: string, date: string, dev: string) => `push:earn:wide:sent:${ticker}:${date}:dev:${dev}`;
export const wideDayKey = (day: string, dev: string) => `push:earn:wide:day:${day}:dev:${dev}`;
export const wideWeekKey = (week: string, dev: string) => `push:earn:wide:wk:${week}:dev:${dev}`;
const DAY = 86400;
const BATCH_SIZE = 10;

export type WideEvent = {
  ticker: string; date: string; hour?: string | null; etTime?: string;
  epsActual?: number | null; revenueActual?: number | null; pct: number | null;
};

/** ET 주(월요일 시작) */
export function etWeekStart(day: string) {
  return addDaysYmd(day, -((weekdayOfYmd(day) + 6) % 7));
}

export function wideRelease(ev: WideEvent, now: number) {
  if (!ev || !reportDate(ev.date) || typeof ev.ticker !== 'string' || !TICKER_RE.test(ev.ticker)
    || (ev.hour !== 'amc' && ev.hour !== 'bmo')) return null;
  const at = stockReleaseAt({ date: ev.date, hour: ev.hour, etTime: ev.etTime, epsActual: ev.epsActual, revenueActual: ev.revenueActual });
  return at && at > now && at - now < 32 * 3600_000 ? at : null;
}

export type WidePick = { event: WideEvent; at: number; watchers: number };

/** 발표일마다 관심 기기 수가 가장 많은 종목 하나(최소 min). 동률은 변동폭 큰 순 → 티커 순. */
export function pickWide(events: WideEvent[], watchers: Map<string, number>, now: number, min = WIDE_MIN_WATCHERS): WidePick[] {
  const byDate = new Map<string, WidePick>();
  for (const event of events) {
    const at = wideRelease(event, now);
    const n = watchers.get(event?.ticker) ?? 0;
    if (!at || n < min) continue;
    const cur = byDate.get(event.date);
    const better = !cur || n > cur.watchers || (n === cur.watchers
      && ((event.pct ?? 0) > (cur.event.pct ?? 0) || ((event.pct ?? 0) === (cur.event.pct ?? 0) && event.ticker < cur.event.ticker)));
    if (better) byDate.set(event.date, { event, at, watchers: n });
  }
  return [...byDate.values()].sort((a, b) => b.watchers - a.watchers || a.at - b.at);
}

export function wideCopy(ev: WideEvent, loc: PromoLoc, korea: boolean) {
  if (ev.pct != null && Number.isFinite(ev.pct) && ev.pct >= 0.05)
    return earnCopy({ ticker: ev.ticker, date: ev.date, hour: ev.hour, pct: ev.pct }, loc, korea);
  // 변동폭이 없으면 숫자 없이(«—» 표시 금지).
  const name = ev.ticker === 'MU' ? { ko: '마이크론', ja: 'マイクロン', en: 'Micron' }[loc] : ev.ticker;
  const [title, body] = {
    ko: [`${name} 실적 D-1`, '발표 전 옵션시장 예상폭과 지난 실적 발표 때의 실제 움직임을 비교해 보세요.'],
    ja: [`明日は${name}の決算`, 'オプション市場の予想変動幅と過去の決算発表時の実際の値動きを比較できます。'],
    en: [`${name} earnings tomorrow`, 'Compare the options-implied move with actual moves after past earnings.'],
  }[loc];
  const off = korea ? '수신거부: 설정 › 알림 › 혜택·할인 알림' : loc === 'ja' ? '通知オフ: 設定 › 通知' : 'Turn off in Settings › Notifications.';
  return { title: (korea ? '(광고) ' : '') + title, body: `SIGNUM HQ · ${body} ${off}` };
}

type Member = {
  token: string; rec: PushTokenRecord; registration: string; platform: Platform; loc: PromoLoc; tz: string;
  korea: boolean; tickers: string[]; signalsOn: boolean; sendable: boolean; pro: boolean; uidHash?: string;
};

/** 주간 미리보기와 같은 동의 규칙(SIGNUM 앱·알림 켜짐·모닝 토글·시스템 권한)으로 푸시 대상 전체를 읽는다. 관심 종목 수는 PRO 포함 전체로 센다. */
export async function wideAudience(redis: Redis, now: number) {
  const members: Member[] = [];
  const tokens = (await redis.smembers<string[]>(ANN_KEYS.tokens)).filter(validToken);
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const rows = await redis.mget<unknown[]>(...batch.flatMap(t => [ANN_KEYS.token(t), TRIAL_PUSH_KEY(t), PA_KEYS.rec(paDevKey(t))]));
    const local: Member[] = [];
    batch.forEach((token, j) => {
      const [raw, trialRaw, alertRaw] = rows.slice(j * 3, j * 3 + 3);
      const rec = parseRecord<PushTokenRecord>(raw);
      if (!rec || (rec.token != null && rec.token !== token) || (rec.app != null && rec.app !== 'signum')) return;
      if (!wantsPush(rec, 'morning') || rec.notifPerm === false) return;
      const platform = String(rec.platform).toLowerCase();
      if (platform !== 'ios' && platform !== 'android') return;
      const loc = toPromoLoc(rec.locale);
      const korea = promoKoreaRecipient(loc, rec.tz);
      const promo = rec.preferences?.promo;
      const proof = proEvidence(token, trialRaw, alertRaw, now);
      local.push({
        token, rec, platform, loc, korea, tz: bfTimeZone(rec.tz, loc),
        registration: typeof raw === 'string' ? raw : JSON.stringify(raw),
        tickers: sanitizeTickers(rec.watchlist?.t) ?? [], signalsOn: wantsPush(rec, 'signals'),
        sendable: korea ? promo === true : promo !== false, pro: proof.pro, uidHash: proof.uidHash,
      });
    });
    const pro = await proHashes(redis, local.filter(m => !m.pro && m.sendable), now);
    for (const m of local) if (m.uidHash && pro.has(m.uidHash)) m.pro = true;
    members.push(...local);
  }
  return members;
}

export function countWatchers(members: { tickers: string[] }[]) {
  const counts = new Map<string, number>();
  for (const m of members) for (const t of new Set(m.tickers)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}

// KEYS: 1 스위치 · 2 등록 원본 · 3 이 발표 넓힌 발송 · 4 ET 하루 · 5 ET 주 횟수 · 6 기존 실적 전날 · 7 내 종목 D-1 ·
// 8 당일 신호 상한 · 9 당일 실적 속보 상한 · 10 공지·실적 전날 7일 자리(24시간 안 생성) · 11 신규 D+1(24시간 안)
const CHECK = `
if ARGV[1] == 'live' and redis.call('GET', KEYS[1]) ~= '1' then return 'switch_off' end
if redis.call('GET', KEYS[2]) ~= ARGV[2] then return 'registration_changed' end
if redis.call('EXISTS', KEYS[3]) == 1 then return 'already_sent' end
if redis.call('EXISTS', KEYS[4]) == 1 then return 'day_cap' end
if tonumber(redis.call('GET', KEYS[5]) or '0') >= tonumber(ARGV[3]) then return 'week_cap' end
if redis.call('EXISTS', KEYS[6]) == 1 then return 'eve_sent' end
if redis.call('EXISTS', KEYS[7]) == 1 then return 'signal_d1_sent' end
if tonumber(redis.call('GET', KEYS[8]) or '0') > 0 then return 'signal_today' end
if tonumber(redis.call('GET', KEYS[9]) or '0') > 0 then return 'flash_today' end
if redis.call('PTTL', KEYS[10]) > tonumber(ARGV[4]) then return 'campaign_today' end
if redis.call('PTTL', KEYS[11]) > tonumber(ARGV[5]) then return 'newbie_today' end
`;
const CLAIM = CHECK + `
redis.call('SET', KEYS[3], '1', 'EX', ARGV[6])
redis.call('SET', KEYS[4], '1', 'EX', ARGV[7])
redis.call('INCR', KEYS[5])
redis.call('EXPIRE', KEYS[5], ARGV[8])
return 'ready'`;
// 전송되지 않은 기기는 이 발표·하루 표식을 지우고 주 횟수를 되돌린다.
const RELEASE = `
redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[2])
local n = tonumber(redis.call('GET', KEYS[3]) or '0')
if n > 1 then redis.call('DECR', KEYS[3]) elseif n == 1 then redis.call('DEL', KEYS[3]) end
return 1`;

function guard(m: Member, ev: WideEvent, day: string) {
  const dev = devKey(m.token);
  const keys = [
    EARN_WIDE_SWITCH, ANN_KEYS.token(m.token), wideSentKey(ev.ticker, ev.date, dev), wideDayKey(day, dev),
    wideWeekKey(etWeekStart(day), dev), `push:earn:sent:${ev.ticker}:${ev.date}:dev:${dev}`,
    SIG_KEYS.sent(dev, ev.ticker, 'earnings_d1', ev.date), SIG_KEYS.cap(day, dev), FLASH_KEYS.cap(day, dev),
    ANN_KEYS.dev(dev), `push:newbie:d1:sent:${dev}`,
  ];
  const head: (string | number)[] = [m.registration, WIDE_WEEK_CAP, (ANN_DEV_TTL_S - DAY) * 1000, (NEWBIE_LIFETIME - DAY) * 1000];
  return { keys, head, undoKeys: keys.slice(2, 5) };
}

type Deps = {
  redis: Redis; now: () => number; dry: boolean;
  /** 실발송을 멈출 시각(같은 함수에서 기존 발송이 먼저 돈 시간을 뺀다). 없으면 시작 +240초 */
  until?: number;
  events(now: number): Promise<WideEvent[]>;
  send(items: SignalPushItem[]): Promise<Map<string, SendOutcome>>;
  stats(day: string, loc: PromoLoc, sent: number, fail: number): Promise<boolean>;
};

const switchOn = async (redis: Redis) => String(await redis.get(EARN_WIDE_SWITCH).catch(() => null)) === '1';

export async function runEarnEveWide(deps: Deps) {
  const { redis, dry } = deps;
  const split = { ko: { ios: 0, android: 0 }, ja: { ios: 0, android: 0 }, en: { ios: 0, android: 0 } };
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const result = {
    mode: 'wide' as const, on: false, picks: [] as { ticker: string; date: string; watchers: number; pct: number | null }[],
    sent: 0, fail: 0, statsFailed: false, skipped, ...(dry ? { split } : {}),
  };
  result.on = await switchOn(redis);
  if (!dry && !result.on) return result;
  const start = deps.now();
  if (inPushBlackout(start)) return result;
  const events = await deps.events(start).catch(() => [] as WideEvent[]);
  if (!events.some(e => wideRelease(e, start))) return result;
  const day = etDateOf(start);
  const members = await wideAudience(redis, start);
  const watchers = countWatchers(members);
  // 발표일당 한 종목 — 처음 고른 종목을 고정해 시간대별 회차가 다른 종목을 고르지 않게 한다(dry 는 읽기만).
  // 실발송에서 고정 기록을 확인하지 못하면 그 발표일은 건너뛴다.
  const picks: WidePick[] = [];
  for (const pick of pickWide(events, watchers, start)) {
    const key = widePickKey(pick.event.date);
    if (!dry) await redis.set(key, pick.event.ticker, { nx: true, ex: 3 * DAY }).catch(() => null);
    const stored = await redis.get(key).catch(() => null);
    const ticker = stored != null ? String(stored) : dry ? pick.event.ticker : null;
    if (ticker === pick.event.ticker) { picks.push(pick); continue; }
    const kept = ticker ? events.find(e => e.ticker === ticker && e.date === pick.event.date) : undefined;
    const at = kept ? wideRelease(kept, start) : null;
    if (kept && at) picks.push({ event: kept, at, watchers: watchers.get(kept.ticker) ?? 0 });
  }
  result.picks = picks.map(p => ({ ticker: p.event.ticker, date: p.event.date, watchers: p.watchers, pct: p.event.pct }));
  if (!picks.length) return result;

  const queue: { m: Member; pick: WidePick }[] = [];
  for (const m of members) {
    if (m.pro) { skip('pro'); continue; }
    if (!m.sendable) { skip('no_promo_consent'); continue; }
    // 현지 전날 19시대에 맞는 발표만. 그 종목을 관심 목록에 두고 신호를 켠 기기는 내 종목 D-1을 받으므로 양보한다.
    const pick = picks.find(p => evening(start, p.at, m.tz) && !(m.signalsOn && m.tickers.includes(p.event.ticker)));
    if (!pick) { skip(picks.some(p => evening(start, p.at, m.tz)) ? 'watcher' : 'not_evening'); continue; }
    queue.push({ m, pick });
  }

  for (let i = 0; i < queue.length; i += BATCH_SIZE) {
    if (!dry && deps.now() > (deps.until ?? start + 240_000)) break;
    const batch = queue.slice(i, i + BATCH_SIZE);
    const picked = await Promise.all(batch.map(async ({ m, pick }) => {
      const ev = pick.event;
      const { keys, head, undoKeys } = guard(m, ev, day);
      if (dry) {
        const reason = String(await redis.evalRo(CHECK + "return 'ready'", keys, ['dry', ...head]));
        if (reason === 'ready') split[m.loc][m.platform]++;
        else skip(reason);
        return null;
      }
      if (!evening(deps.now(), pick.at, m.tz)) { skip('not_evening'); return null; }
      const reason = String(await redis.eval(CLAIM, keys, ['live', ...head, 30 * DAY, 2 * DAY, 8 * DAY]));
      if (reason !== 'ready') { skip(reason); return null; }
      const copy = wideCopy(ev, m.loc, m.korea);
      const item: SignalPushItem = {
        id: devKey(m.token), token: m.token, platform: m.platform, ...copy, quiet: false, thread: `sig-${ev.ticker}`,
        data: { type: EARN_TYPE, src: EARN_SRC, locale: m.loc, t: ev.ticker, path: `/app-view/cmd?t=${ev.ticker}`, w: '1' },
      };
      return { item, at: pick.at, undoKeys };
    }));
    const claimed = picked.filter(p => p !== null);
    if (!claimed.length) continue;
    const undo = (list: typeof claimed) => Promise.all(list.map(p => redis.eval(RELEASE, p.undoKeys, []).catch(() => 0)));
    if (!await switchOn(redis)) { await undo(claimed); break; }
    const late = claimed.filter(p => deps.now() >= p.at);
    await undo(late);
    const items = claimed.filter(p => !late.includes(p));
    if (!items.length) continue;
    const out = await deps.send(items.map(p => p.item)).catch(() => new Map<string, SendOutcome>());
    await undo(items.filter(p => out.get(p.item.id) !== 'ok'));
    for (const loc of new Set(items.map(p => p.item.data.locale as PromoLoc))) {
      const local = items.filter(p => p.item.data.locale === loc);
      const sent = local.filter(p => out.get(p.item.id) === 'ok').length;
      const fail = local.length - sent;
      result.sent += sent;
      result.fail += fail;
      if (!await deps.stats(day, loc, sent, fail).catch(() => false)) result.statsFailed = true;
    }
  }
  return result;
}
