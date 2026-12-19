import type { Redis } from '@upstash/redis';
import { EARN_SRC, EARN_TYPE } from '@/lib/app/earnPush';
import { reportDate } from '@/lib/app/reportLink';
import type { StockCard as Card } from '@/lib/app/oneStock';
import { stockReleaseAt } from '@/lib/app/watchlistInsights';
import { impliedPctText } from '@/lib/earnings/earningsImplied';
import { addDaysYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { PA_KEYS, paDevKey, validToken, type ProAlertRecord } from '@/lib/proAlerts/core';
import { devKey, inPushBlackout, localMinutes, sanitizeTickers, SIG_KEYS } from '@/lib/signals/plan';
import { TICKER_RE, type Platform } from '@/lib/signals/types';
import { ANN_DEV_TTL_S, ANN_KEYS } from './announce';
import { bfTimeZone } from './bfPush';
import { campaignMarks, nightMark } from './nightFeature';
import { parseRecord, type PushTokenRecord } from './prefs';
import { promoKoreaRecipient, toPromoLoc, type PromoLoc } from './promoConsent';
import { NEWBIE_LIFETIME } from './runNewbieD1';
import type { SignalPushItem, SendOutcome } from './sendSignal';
import { weeklyStockSentKey } from './weeklyPreview';
import { TRIAL_PUSH_KEY, type TrialPushRecord } from './trialPush';
import { TRIAL_VALUE_SENT_TTL_S, TRIAL_VALUE_SENT_KEY } from './trialValuePush';

export const EARN_SWITCH = 'earn-eve-push:on';
export const earnStatsKey = (day: string) => `push:stats:earn:${day}`;
const DAY = 86400;
const BATCH_SIZE = 10;

export function eveRelease(card: Card | null, now: number) {
  if (!card || !reportDate(card.date) || typeof card.ticker !== 'string' || !TICKER_RE.test(card.ticker) || !Number.isFinite(card.pct) || card.pct < 0.05
    || (card.hour !== 'amc' && card.hour !== 'bmo')) return null;
  const at = stockReleaseAt(card);
  return at && at > now && at - now < 32 * 3600_000 ? at : null;
}

export function evening(now: number, at: number, tz: string) {
  const mins = localMinutes(tz, now);
  if (mins == null || mins < 19 * 60 || mins >= 20 * 60 || now >= at || inPushBlackout(now)) return false;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return addDaysYmd(day.format(now), 1) === day.format(at);
}

export function earnCopy(card: Card, loc: PromoLoc, korea: boolean) {
  const name = card.ticker === 'MU' ? { ko: '마이크론', ja: 'マイクロン', en: 'Micron' }[loc] : card.ticker;
  const pct = impliedPctText(card.pct);
  const [title, body] = {
    ko: [`${name} 실적 D-1 · 옵션시장 예상 변동 ${pct}`, '발표 전 예상폭과 지난 실적 발표 때의 실제 움직임을 비교해 보세요.'],
    ja: [`明日は${name}の決算 · オプション市場の予想変動幅 ${pct}`, '今回の予想変動幅と過去の決算発表時の実際の値動きを比較できます。'],
    en: [`${name} earnings tomorrow · Options imply ${pct}`, 'Compare the implied move with actual moves after past earnings.'],
  }[loc];
  const off = korea ? '수신거부: 설정 › 알림 › 혜택·할인 알림' : loc === 'ja' ? '通知オフ: 設定 › 通知' : 'Turn off in Settings › Notifications.';
  return { title: (korea ? '(광고) ' : '') + title, body: `SIGNUM HQ · ${body} ${off}` };
}

type Device = {
  token: string; rec: PushTokenRecord; platform: Platform; loc: PromoLoc; tz: string;
  registration: string; uidHash?: string;
};

// 기기 자료만으로 PRO·검증 체험을 판정한다. uidHash 는 고객별 PRO 증빙(PA_KEYS.pro)을 추가로 볼 때 쓴다.
// 넓힌 실적 전날 푸시(earningsEveWide)도 같은 판정을 쓴다.
export function proEvidence(token: string, trialRaw: unknown, alertRaw: unknown, now: number): { pro: boolean; uidHash?: string } {
  const trial = parseRecord<TrialPushRecord>(trialRaw);
  if (trial?.token === token && trial.verified === true && Number.isFinite(trial.expiresAt) && trial.expiresAt > now) return { pro: true };
  const alert = parseRecord<ProAlertRecord>(alertRaw);
  const matching = alert?.token === token ? alert : null;
  if (matching && Number.isFinite(matching.proUntil) && matching.proUntil > now) return { pro: true };
  const uidHash = matching?.uidHash && /^u[0-9a-f]{31}$/.test(matching.uidHash) ? matching.uidHash : undefined;
  return { pro: false, uidHash };
}

export async function proHashes(redis: Redis, devices: { uidHash?: string }[], now: number) {
  const hashes = [...new Set(devices.flatMap(d => d.uidHash ? [d.uidHash] : []))];
  const pro = new Set<string>();
  if (hashes.length) {
    const values = await redis.mget<unknown[]>(...hashes.map(PA_KEYS.pro));
    hashes.forEach((hash, j) => {
      const proof = parseRecord<{ until: number }>(values[j]);
      if (proof && Number.isFinite(proof.until) && proof.until > now) pro.add(hash);
    });
  }
  return pro;
}

async function candidates(redis: Redis, card: Card, now: number, at: number) {
  const devices: Device[] = [];
  const tokens = (await redis.smembers<string[]>(ANN_KEYS.tokens)).filter(validToken);
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const rows = await redis.mget<unknown[]>(...batch.flatMap(t => [
      ANN_KEYS.token(t), TRIAL_PUSH_KEY(t), PA_KEYS.rec(paDevKey(t)),
    ]));
    const eligible: Device[] = [];
    batch.forEach((token, j) => {
      const [raw, trialRaw, alertRaw] = rows.slice(j * 3, j * 3 + 3);
      const rec = parseRecord<PushTokenRecord>(raw);
      if (!rec || (rec.token != null && rec.token !== token) || (rec.app != null && rec.app !== 'signum')) return;
      if (rec.preferences?.promo !== true || rec.preferences.enabled === false || rec.notifPerm === false) return;
      const platform = String(rec.platform).toLowerCase();
      if (platform !== 'ios' && platform !== 'android') return;
      const seen = Date.parse(rec.lastSeenAt ?? '');
      if (Number.isFinite(seen) && now - seen < DAY * 1000) return;
      // 내 종목 D-1이 나중에 발송될 수 있다. 신호 설정과 무관하게 해당 종목은 양보한다.
      if (sanitizeTickers(rec.watchlist?.t)?.includes(card.ticker)) return;
      const loc = toPromoLoc(rec.locale);
      const tz = bfTimeZone(rec.tz, loc);
      if (!evening(now, at, tz)) return;

      const proof = proEvidence(token, trialRaw, alertRaw, now);
      if (proof.pro) return;
      const uidHash = proof.uidHash;
      eligible.push({ token, rec, platform, loc, tz, uidHash, registration: typeof raw === 'string' ? raw : JSON.stringify(raw) });
    });
    // 가격 알림이 이미 확인한 고객별 유효 시각만 추가로 조회한다.
    const pro = await proHashes(redis, eligible, now);
    devices.push(...eligible.filter(d => !d.uidHash || !pro.has(d.uidHash)));
  }
  return devices;
}

// 등록 원본이 바뀌면 동의·관심 종목을 다시 판단할 다음 회차로 넘긴다.
// KEYS 3~6은 실적 이벤트, 공지 7일, 기존 D-1, 주간 성공 기록이다. 뒤에는 캠페인별 잔여 TTL을 비교한다.
const check = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
if redis.call('EXISTS', KEYS[3], KEYS[4], KEYS[5], KEYS[6]) > 0 then return 0 end
for k = 7, #KEYS do
  local left = redis.call('PTTL', KEYS[k])
  if left == -1 or (left >= 0 and left > tonumber(ARGV[k - 4])) then return 0 end
end
`;
const claim = check + `
if redis.call('GET', KEYS[1]) ~= '1' then return 0 end
redis.call('SET', KEYS[3], '1', 'EX', 30*86400)
redis.call('SET', KEYS[4], 'earn', 'EX', ARGV[2])
return 1`;
// 실제로 전송되지 않은 기기는 이벤트·7일 공지 기록을 되돌려 다른 캠페인을 막지 않는다(관문 12161019 #2).
const release = `
redis.call('DEL', KEYS[1])
if redis.call('GET', KEYS[2]) == 'earn' then redis.call('DEL', KEYS[2]) end
return 1`;

function guard(d: Device, card: Card, recentNight: Set<PromoLoc>) {
  const dev = devKey(d.token);
  const gap = ANN_KEYS.dev(dev);
  const keys = [
    EARN_SWITCH, ANN_KEYS.token(d.token), `push:earn:sent:${card.ticker}:${card.date}:dev:${dev}`, gap,
    SIG_KEYS.sent(dev, card.ticker, 'earnings_d1', card.date), weeklyStockSentKey(dev, card.ticker, card.date),
  ];
  const args: (number | string)[] = [d.registration, ANN_DEV_TTL_S];
  function mark(key: string, ttl: number, window = ANN_DEV_TTL_S) {
    keys.push(key);
    args.push((ttl - window) * 1000);
  }
  for (const campaign of campaignMarks) {
    const key = campaign.key(d.token);
    if (key !== gap) mark(key, campaign.ttl);
  }
  mark(TRIAL_VALUE_SENT_KEY('d1', d.token), TRIAL_VALUE_SENT_TTL_S);
  // 신규 푸시는 종목을 기록하지 않는다. 14일 후보 범위 전체를 보호한다.
  mark(`push:newbie:d1:sent:${dev}`, NEWBIE_LIFETIME, 14 * DAY);
  if (recentNight.has(d.loc)) mark(nightMark(d.token), 0);
  return { keys, args };
}

type Deps = {
  redis: Redis; now: () => number; dry: boolean;
  card(now: number): Promise<Card | null>;
  send(items: SignalPushItem[]): Promise<Map<string, SendOutcome>>;
  stats(day: string, loc: PromoLoc, sent: number, fail: number): Promise<boolean>;
};

export async function runEarnEve(deps: Deps) {
  const { redis, dry } = deps;
  const split = { ko: { ios: 0, android: 0 }, ja: { ios: 0, android: 0 }, en: { ios: 0, android: 0 } };
  const result = { sent: 0, fail: 0, statsFailed: false };
  const summary = () => dry ? split : result;
  if (!dry && String(await redis.get(EARN_SWITCH)) !== '1') return summary();
  const start = deps.now();
  const card = await deps.card(start);
  const at = eveRelease(card, start);
  if (!card || !at || inPushBlackout(start)) return summary();
  const day = etDateOf(start);
  // 야간 기능 푸시는 영구 기기 키만 있어 최근 발송일 통계를 같이 본다.
  const recentNight = new Set<PromoLoc>();
  for (let i = 0; i <= 7; i++) {
    const [ko, ja] = await redis.hmget(`push:stats:night:${addDaysYmd(day, -i)}`, 'ko_targets', 'ja_targets')
      .then(v => [v?.ko_targets, v?.ja_targets]);
    if (Number(ko) > 0) recentNight.add('ko');
    if (Number(ja) > 0) recentNight.add('ja');
  }
  const devices = await candidates(redis, card, start, at);
  for (let i = 0; i < devices.length; i += BATCH_SIZE) {
    // 300초 함수에서 마지막 발송과 통계 기록 시간을 남긴다.
    if (!dry && deps.now() - start > 240_000) break;
    const batch = devices.slice(i, i + BATCH_SIZE);
    const picked = await Promise.all(batch.map(async d => {
      const { keys, args } = guard(d, card, recentNight);
      if (dry) {
        if (Number(await redis.evalRo(check + 'return 1', keys, args)) === 1) split[d.loc][d.platform]++;
        return null;
      }
      if (!evening(deps.now(), at, d.tz)) return null;
      if (Number(await redis.eval(claim, keys, args)) !== 1) return null;
      const copy = earnCopy(card, d.loc, promoKoreaRecipient(d.loc, d.rec.tz));
      return { id: devKey(d.token), token: d.token, platform: d.platform, ...copy, quiet: false,
        thread: `sig-${card.ticker}`, data: { type: EARN_TYPE, src: EARN_SRC, locale: d.loc, t: card.ticker,
          path: `/app-view/cmd?t=${card.ticker}` } };
    }));
    const items = picked.filter(it => it !== null);
    if (!items.length) continue;
    const undo = (ids: Set<string>) => Promise.all(items.filter(it => ids.has(it.id)).map(it =>
      redis.eval(release, [`push:earn:sent:${card.ticker}:${card.date}:dev:${it.id}`, ANN_KEYS.dev(it.id)], []).catch(() => 0)));
    if (deps.now() >= at || String(await redis.get(EARN_SWITCH)) !== '1') {
      await undo(new Set(items.map(it => it.id)));
      break;
    }
    const out = await deps.send(items).catch(() => new Map<string, SendOutcome>());
    await undo(new Set(items.filter(it => out.get(it.id) !== 'ok').map(it => it.id)));
    for (const loc of new Set(items.map(it => it.data.locale))) {
      const local = items.filter(it => it.data.locale === loc);
      const sent = local.filter(it => out.get(it.id) === 'ok').length;
      const fail = local.length - sent;
      result.sent += sent;
      result.fail += fail;
      if (!await deps.stats(day, loc, sent, fail).catch(() => false)) result.statsFailed = true;
    }
  }
  return summary();
}
