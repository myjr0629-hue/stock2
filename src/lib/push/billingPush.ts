// ============================================================================
// 체험 뒤 결제 실패 알림 — 유예가 끝나기 전에 «결제가 완료되지 않았어요»를 한 번 보낸다 (2026-12-29)
// ----------------------------------------------------------------------------
// 왜: 체험 종료 D-2 푸시(lib/push/trialPush)를 이미 받은 고객은 «보냄» 표식 때문에 결제 실패 문구를 받을 수 없었고,
//   앱을 다시 열지 않으면 결제 실패를 우리 쪽에서 알릴 길이 없었다(앱 안 시트는 앱을 열어야 보인다).
// 흐름: ① RC 웹훅 BILLING_ISSUE(체험) 또는 앱 보고(/api/push/trial 의 RC 확인 값) → 대상(push:billing:due, 점수 = 유예 종료)
//       ② 매시 크론(/api/cron/trial-push 맨 앞)이 기기 조건·현지 09~21시·6시간 안 실행을 거르고 RC 를 다시 읽어 «지금도 결제 문제»일 때만 보낸다
//       ③ 갱신 성공·해지·만료 웹훅이 오면 대상에서 뺀다
// 거래 안내다(할인·가격·긴급함 없음). 고객·토큰당 한 번 · 실패해도 표식을 놓지 않는다(중복보다 누락). 끄기: Redis billing-push:off=1
// ============================================================================
import { PRO_ENTITLEMENT_ID } from '@/config/iap';
import { sealUid, type ComebackRedis } from '@/lib/push/comebackPush';
import { boundToken } from '@/lib/push/trialPushLua';
import { fallbackTimeZone, localHourIn, TRIAL_PUSH_HOURS, TRIAL_PUSH_MIN_MS, TRIAL_PUSH_RECENT_OPEN_MS } from '@/lib/push/trialPush';
import { TRIAL_PUSH_OWNER_KEY, TRIAL_PUSH_UID_KEY, trialFromSubscriber, trialUidHash } from '@/lib/push/trialVerify';
import { toTrialSaveLocale } from '@/lib/app/trialSaveDate';

export const BILLING_ZSET = 'push:billing:due';
export const BILLING_ENTRY_KEY = (uh: string) => `push:billing:e:${uh}`;
/** 한국 «유료 전환 동의 없음»(해지·만료 사유 PRICE_INCREASE) 표식 — 결제 실패와 거의 동시에 오므로 항목과 따로 적는다(서로 덮어쓰지 않게).
 *  grace = 유예 중 · ended = PRO 종료. 유예 종료 시각은 믿지 않는다: 1/12 까지라던 유예가 7시간 만에 끝난 실측(12/27) → 문구에 날짜를 쓰지 않는다 */
export type ConsentState = 'grace' | 'ended';
export const consentState = (v: unknown): ConsentState | null => (v === 'grace' || v === 'ended' ? v : null);
/** 종료 안내를 보낼 수 있는 기간 */
export const CONSENT_ENDED_MS = 3 * 86400_000;
export const BILLING_CONSENT_KEY = (uh: string) => `push:billing:c:${uh}`;
export const BILLING_SENT_KEY = (token: string) => `push:billing:sent:${token}`;
export const BILLING_SENT_UID_KEY = (uh: string) => `push:billing:sentuid:${uh}`;
export const BILLING_OFF_KEY = 'billing-push:off';
export const BILLING_SENT_TTL_S = 25 * 86400;
export const BILLING_MAX_PER_RUN = 20;
/** 유예 종료로 받아 주는 범위 — 이보다 멀면 값이 이상한 것으로 본다 */
export const BILLING_HORIZON_MS = 40 * 86400_000;

/** x = 유예 종료 · u = 암호화한 RC ID(이 기능 전에 온 결제 실패를 손으로 넣은 항목은 '' — RC 재확인 없이 웹훅 해제만 믿는다) · p = 스토어 플랫폼 */
export interface BillingEntry { x: number; u: string; p: 'ios' | 'android' }
export function parseBillingEntry(raw: unknown): BillingEntry | null {
  let v: unknown = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { return null; } }
  const e = v as Partial<BillingEntry> | null;
  return e && typeof e === 'object' && typeof e.x === 'number' && Number.isFinite(e.x) && typeof e.u === 'string' && (e.p === 'ios' || e.p === 'android') ? e as BillingEntry : null;
}

const uidOk = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
/** 결제가 풀렸거나(갱신·재개) 더는 알릴 일이 아닌 것(해지·만료·상품 변경) */
const CLEAR_TYPES = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION', 'PRODUCT_CHANGE', 'EXPIRATION']);

export function billingWebhookAction(body: unknown, now: number): { kind: 'enqueue'; uids: string[]; graceEnd: number; platform: 'ios' | 'android'; consent?: ConsentState } | { kind: 'clear'; uids: string[] } | null {
  const e = (body as { event?: Record<string, unknown> } | null)?.event;
  if (!e || typeof e !== 'object' || typeof e.type !== 'string' || e.environment !== 'PRODUCTION') return null;
  const uids = [...new Set([e.app_user_id, e.original_app_user_id, ...(Array.isArray(e.aliases) ? e.aliases.slice(0, 5) : [])].filter(uidOk))];
  if (!uids.length) return null;
  // 결제 실패도 CANCELLATION(BILLING_ERROR)을 함께 보낸다 — 그것은 해제가 아니다
  // ★12/30 체험 끝의 PRICE_INCREASE 도 해제가 아니다 — 한국 «유료 전환 동의 없음». 종료 뒤 27시간에 다시 이어진 실측(12/10 체험)
  const consent = e.type === 'CANCELLATION' && e.cancel_reason === 'PRICE_INCREASE' && e.period_type === 'TRIAL';
  const ended = e.type === 'EXPIRATION' && e.expiration_reason === 'PRICE_INCREASE' && e.period_type === 'TRIAL';
  if (!ended && (CLEAR_TYPES.has(e.type) || (e.type === 'CANCELLATION' && e.cancel_reason !== 'BILLING_ERROR' && !consent))) return { kind: 'clear', uids };
  if ((e.type !== 'BILLING_ISSUE' && !consent && !ended) || e.period_type !== 'TRIAL') return null;
  const platform = e.store === 'APP_STORE' ? 'ios' : e.store === 'PLAY_STORE' ? 'android' : null;
  if (!platform) return null;
  const ents = Array.isArray(e.entitlement_ids) ? e.entitlement_ids : null;
  if (ents && !ents.includes(PRO_ENTITLEMENT_ID)) return null;
  if (ended) return { kind: 'enqueue', uids, graceEnd: now + CONSENT_ENDED_MS, platform, consent: 'ended' };
  const graceEnd = [e.grace_period_expiration_at_ms, e.expiration_at_ms].find((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > now);
  // 유예가 없으면 PRO 가 이미 꺼졌다 — «○일까지 쓸 수 있어요»가 거짓이 된다
  if (graceEnd === undefined || graceEnd > now + BILLING_HORIZON_MS) return null;
  return { kind: 'enqueue', uids, graceEnd, platform, ...(consent ? { consent: 'grace' as const } : {}) };
}

/** 대상에 넣기 — 이미 보낸 고객은 넣지 않는다 */
export async function enqueueBilling(redis: ComebackRedis, uid: string, graceEnd: number, platform: 'ios' | 'android', secret: string, now: number): Promise<'enqueued' | 'sent' | 'no_secret'> {
  const uh = trialUidHash(uid);
  if ((await redis.get(BILLING_SENT_UID_KEY(uh))) != null) return 'sent';
  const u = sealUid(uid, secret);
  if (!u) return 'no_secret';
  const entry: BillingEntry = { x: graceEnd, u, p: platform };
  await redis.set(BILLING_ENTRY_KEY(uh), JSON.stringify(entry), { ex: Math.max(60, Math.ceil((graceEnd - now) / 1000)) });
  await redis.zadd(BILLING_ZSET, { score: graceEnd, member: uh });
  return 'enqueued';
}

/** RC 웹훅 본문 → 넣기·빼기. 실패해도 웹훅 응답에 영향을 주지 않게 호출부가 감싼다 */
export async function applyBillingWebhook(body: unknown, redis: ComebackRedis, secret: string, now = Date.now()): Promise<'enqueued' | 'cleared' | 'ignored' | 'no_token' | 'sent' | 'no_secret'> {
  const a = billingWebhookAction(body, now);
  if (!a) return 'ignored';
  if (a.kind === 'clear') {
    for (const uid of a.uids) { const uh = trialUidHash(uid); await redis.zrem(BILLING_ZSET, uh); await redis.del(BILLING_ENTRY_KEY(uh), BILLING_CONSENT_KEY(uh)); }
    return 'cleared';
  }
  for (const uid of a.uids) {
    const uh = trialUidHash(uid), token = boundToken(await redis.get(TRIAL_PUSH_UID_KEY(uh)));
    if (!token || String((await redis.get(TRIAL_PUSH_OWNER_KEY(token))) ?? '') !== uh) continue;
    if (a.consent) await redis.set(BILLING_CONSENT_KEY(uh), a.consent, { ex: Math.max(60, Math.ceil((a.graceEnd - now) / 1000)) });
    return enqueueBilling(redis, uid, a.graceEnd, a.platform, secret, now);
  }
  return 'no_token';
}

export type BillingTokenRec = { app?: string; platform?: string; locale?: string; preferences?: { enabled?: boolean } | null; notifPerm?: boolean; tz?: string; lastSeenAt?: string };
export type BillingSkip = 'invalid' | 'window' | 'sent' | 'unbound' | 'recent_push' | 'unregistered' | 'muted' | 'no_permission' | 'recent_open' | 'quiet_hours';

/** 지금 보낼까(RC 재확인 전) */
export function billingDecision(entry: BillingEntry | null, token: string | null, rec: BillingTokenRec | null, now: number, state: { sent: boolean; recentPush: boolean }): 'send' | BillingSkip {
  if (!entry) return 'invalid';
  if (entry.x - now <= TRIAL_PUSH_MIN_MS) return 'window';
  if (state.sent) return 'sent';
  if (!token) return 'unbound';
  if (!rec || (rec.app && rec.app !== 'signum') || (rec.platform && rec.platform !== entry.p)) return 'unregistered';
  if (rec.preferences && rec.preferences.enabled === false) return 'muted';
  if (rec.notifPerm === false) return 'no_permission';
  if (state.recentPush) return 'recent_push';
  if (now - (Date.parse(rec.lastSeenAt ?? '') || 0) < TRIAL_PUSH_RECENT_OPEN_MS) return 'recent_open';
  const loc = toTrialSaveLocale(rec.locale || 'en');
  const hour = localHourIn(now, rec.tz || fallbackTimeZone(loc)) ?? localHourIn(now, fallbackTimeZone(loc));
  if (hour == null || hour < TRIAL_PUSH_HOURS[0] || hour >= TRIAL_PUSH_HOURS[1]) return 'quiet_hours';
  return 'send';
}

/** 보내기 직전 RC 재확인 — 지금도 «체험 뒤 결제 문제 · 유예 중»이면 유예 종료 시각, 아니면 'resolved', 못 읽으면 'rc_unavailable' */
export async function readBillingRc(uid: string, platform: 'ios' | 'android', key: string | undefined, now: number, fetchImpl: typeof fetch = fetch, timeoutMs = 3000, consent: ConsentState | null = null): Promise<number | 'resolved' | 'rc_unavailable'> {
  if (!key) return 'rc_unavailable';
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}`, {
      method: 'GET', cache: 'no-store', signal: ctrl.signal,
      headers: { Authorization: `Bearer ${key}`, 'X-Platform': platform, Accept: 'application/json' },
    });
    if (res.status === 404) return 'resolved';
    if (!res.ok) return 'rc_unavailable';
    const json = await res.json();
    if (!json || typeof json !== 'object' || !('subscriber' in json)) return 'rc_unavailable';
    if (consent === 'ended') {
      // 다시 구독했거나 다른 권한이 살아 있으면 «끝났어요»가 거짓이다
      const pro = (json as { subscriber?: Record<string, any> }).subscriber?.entitlements?.[PRO_ENTITLEMENT_ID];
      const end = Math.max(...[pro?.expires_date, pro?.grace_period_expires_date].map((x) => Date.parse(x ?? '')).filter(Number.isFinite));
      return pro && Number.isFinite(end) && end <= now ? now + CONSENT_ENDED_MS : 'resolved';
    }
    const t = trialFromSubscriber(json, now);
    // 동의 없음은 결제 문제와 해지 감지가 함께 서 있다 — 스스로 해지한 사람은 해지 웹훅이 이미 대상에서 뺐다
    return t?.billingIssue || (consent && t?.billingAndOff) ? t.expiresAt : 'resolved';
  } catch { return 'rc_unavailable'; } finally { clearTimeout(timer); }
}
