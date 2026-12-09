import { PRO_MONTHLY_PRODUCT_ID, PRO_ANNUAL_PRODUCT_ID } from '@/config/iap';
import { TRIAL_PUSH_SEQ_TTL_S } from './trialPushLua';
import { trialUidHash } from './trialVerify';
import { TRIAL_REMINDER_ON_KEY } from '@/lib/app/trialReminder';
import { TRIAL_VALUE_MIN_LEN_MS, TRIAL_VALUE_SHORT_MAX_MS } from './trialValuePush';

// A store cancellation can arrive while the app is closed. Only the verified
// trial with the same owner, store and expiry may change reminder lanes.
export function renewalOwners(e: Record<string, unknown>): string[] {
  if (e.environment !== 'PRODUCTION' || e.period_type !== 'TRIAL' ||
      (e.type !== 'CANCELLATION' && e.type !== 'UNCANCELLATION') ||
      (e.store !== 'APP_STORE' && e.store !== 'PLAY_STORE')) return [];
  const product = typeof e.product_id === 'string' ? e.product_id.split(':')[0] : '';
  if (product !== PRO_MONTHLY_PRODUCT_ID && product !== PRO_ANNUAL_PRODUCT_ID) return [];
  const ids = [e.app_user_id, e.original_app_user_id, ...(Array.isArray(e.aliases) ? e.aliases.slice(0, 5) : [])];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200).map(trialUidHash))];
}

// Appended to the existing authenticated webhook's atomic Redis command.
// Preserve the last app-open time, record TTL and newer app reports/webhooks.
export const SYNC_TRIAL_RENEWAL_LUA = `
if redis.call('GET', '${TRIAL_REMINDER_ON_KEY}') == '1' then
  local e = cjson.decode(ARGV[1])
  for i = 5, #ARGV do
    local owner = ARGV[i]
    local binding = redis.call('GET', 'push:trial:uid:' .. owner)
    if binding and string.sub(binding, 1, 2) == 't:' then
      local token = string.sub(binding, 3)
      local key = 'push:trial:' .. token
      local seq = 'push:trial:seq:' .. token
      local raw = redis.call('GET', key)
      if raw and redis.call('GET', 'push:trial:owner:' .. token) == owner and tonumber(redis.call('GET', seq) or '0') < e.at and tonumber(redis.call('GET', 'push:trial:uidseq:' .. owner) or '0') <= e.at then
        local rec = cjson.decode(raw)
        if rec.verified == true and rec.periodType == 'TRIAL' and rec.store == ARGV[4] and rec.expiresAt == e.expires and rec.startedAt then
          local length = rec.expiresAt - rec.startedAt
          if length >= ${TRIAL_VALUE_MIN_LEN_MS} and length <= ${TRIAL_VALUE_SHORT_MAX_MS} then
            rec.willRenew = e.type == 'UNCANCELLATION'
            rec.rcRenewalOff = nil
            if rec.willRenew then redis.call('ZREM', 'push:trial:due', token)
            else redis.call('ZADD', 'push:trial:due', rec.expiresAt, token) end
            redis.call('SET', key, cjson.encode(rec), 'KEEPTTL')
            redis.call('SET', seq, e.at, 'EX', ${TRIAL_PUSH_SEQ_TTL_S})
            redis.call('SET', 'push:trial:uidseq:' .. owner, e.at, 'EX', ${TRIAL_PUSH_SEQ_TTL_S})
          end
        end
      end
    end
  end
end`;
