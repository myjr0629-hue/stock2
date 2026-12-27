import { timingSafeEqual } from 'node:crypto';
import { pseudonym } from '../giftShare/server';

export const TTL_SECONDS = 120 * 86400;
export const PREFIX = 'rc:cohort:v1';
const TYPES = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'CANCELLATION', 'UNCANCELLATION', 'EXPIRATION', 'NON_RENEWING_PURCHASE',
  // 가격 인상 동의 — 원장 기록만 한다(권한·푸시·화면에 연결하지 않는다). 구매·만료 시각과 기간 종류는 이 이벤트에 없다. 배포 뒤 2주 0건이면 지운다.
  'PRICE_INCREASE_CONSENT_REQUIRED', 'PRICE_INCREASE_CONSENT_APPROVED',
  // 결제 실패 첫 신호 — 이것도 기록만. 해지(BILLING_ERROR)는 하루 넘게 늦게 온 적이 있다(12/16).
  'BILLING_ISSUE']);
const REASONS = new Set(['UNSUBSCRIBE', 'BILLING_ERROR', 'DEVELOPER_INITIATED', 'PRICE_INCREASE', 'CUSTOMER_SUPPORT', 'UNKNOWN', 'PRODUCT_CHANGE']);
type TrialOffer = 'code' | 'no_code' | 'unknown';
export type RecordEvent = { store?: string; country?: string; product?: string; currency?: string; offerType?: TrialOffer; presentedOffering?: boolean; user: string; transaction: string | null; type: string; period: string; at: number; purchased: number | null; expires: number | null; reason: string | null; environment: string };
const timestamp = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 8640000000000000 ? v : null;
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1024;
export function authorized(header: string | null, secret: string): boolean {
  if (!secret || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
// 코드·오퍼링 식별자는 저장하지 않는다. 오퍼링 표시만으로 코드 사용 여부를 단정할 수 없다.
// ★12/20 매출 판독용 — 스토어·국가·상품·통화(개인정보 아님, 형식 검사 뒤에만 저장).
const STORES = new Set(['APP_STORE', 'PLAY_STORE', 'STRIPE', 'MAC_APP_STORE', 'AMAZON', 'PROMOTIONAL']);
function saleMeta(e: Record<string, unknown>) {
  const out: { store?: string; country?: string; product?: string; currency?: string } = {};
  if (typeof e.store === 'string' && STORES.has(e.store)) out.store = e.store;
  if (typeof e.country_code === 'string' && /^[A-Z]{2}$/.test(e.country_code)) out.country = e.country_code;
  if (typeof e.product_id === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(e.product_id)) out.product = e.product_id;
  if (typeof e.currency === 'string' && /^[A-Z]{3}$/.test(e.currency)) out.currency = e.currency;
  return out;
}
function trialOffer(e: Record<string, unknown>) {
  const offerType: TrialOffer = id(e.offer_code) && e.offer_code.trim() ? 'code'
    : e.offer_code === null ? 'no_code' : 'unknown';
  return { offerType, presentedOffering: id(e.presented_offering_id) || id(e.presented_offering) };
}
export function normalize(body: unknown, secret: string): { key: string; event: RecordEvent } | 'ignore' | null {
  if (!secret || !body || typeof body !== 'object') return null;
  const e = (body as {event?: Record<string, unknown>}).event;
  if (!e || typeof e !== 'object' || !id(e.id) || !id(e.type)) return null;
  if (!TYPES.has(e.type)) return 'ignore';
  if (!id(e.app_user_id) || !timestamp(e.event_timestamp_ms)) return null;
  const period = e.period_type === 'TRIAL' ? 'TRIAL' : e.period_type === 'NORMAL' ? 'NORMAL' : 'OTHER';
  const environment = e.environment === 'PRODUCTION' ? 'PRODUCTION' : e.environment === 'SANDBOX' ? 'SANDBOX' : 'UNKNOWN';
  const hash = (kind: string, value: string) => pseudonym(`rc-cohort-${kind}`, value, secret);
  return { key: `${PREFIX}:event:${hash('event', e.id)}`, event: {
    ...(e.type === 'INITIAL_PURCHASE' && period === 'TRIAL' ? trialOffer(e) : {}),
    ...saleMeta(e),
    user: hash('user', e.app_user_id), transaction: id(e.original_transaction_id) ? hash('transaction', e.original_transaction_id) : null,
    type: e.type, period, at: timestamp(e.event_timestamp_ms)!, purchased: timestamp(e.purchased_at_ms), expires: timestamp(e.expiration_at_ms),
    reason: typeof e.cancel_reason === 'string' && REASONS.has(e.cancel_reason) ? e.cancel_reason :
      typeof e.expiration_reason === 'string' && REASONS.has(e.expiration_reason) ? e.expiration_reason : null, environment,
  }};
}
// Validate key types before the first write: Redis Lua does not roll back runtime errors.
export const INSERT_LUA = `
local eventType = redis.call('TYPE', KEYS[1]).ok
local countType = redis.call('TYPE', KEYS[2]).ok
if (eventType ~= 'none' and eventType ~= 'string') or (countType ~= 'none' and countType ~= 'hash') then return redis.error_reply('invalid key type') end
if eventType ~= 'none' then return 0 end
local old = redis.call('HGET', KEYS[2], ARGV[3])
if old and (not tonumber(old) or tonumber(old) ~= math.floor(tonumber(old)) or tonumber(old) < 0 or tonumber(old) >= 9007199254740991) then return redis.error_reply('invalid count') end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('HINCRBY', KEYS[2], ARGV[3], 1)
redis.call('EXPIRE', KEYS[2], ARGV[2])
return 1
`;
export type Store = { eval: (script: string, keys: string[], args: (string | number)[]) => Promise<unknown> };
export async function insert(store: Store, normalized: {key: string; event: RecordEvent}, now = Date.now()): Promise<'inserted' | 'duplicate'> {
  const day = new Date(now).toISOString().slice(0, 10);
  const result = await store.eval(INSERT_LUA, [normalized.key, `${PREFIX}:received:${day}`], [JSON.stringify(normalized.event), TTL_SECONDS, normalized.event.type]);
  if (result === 1) return 'inserted';
  if (result === 0) return 'duplicate';
  throw new Error('invalid storage response');
}
