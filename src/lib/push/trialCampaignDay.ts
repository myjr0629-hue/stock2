import type { Redis } from '@upstash/redis';
import { addDaysYmd, etWallToMs, weekdayOfYmd } from '@/lib/earningsWeek';
import { etDay } from '@/lib/app/funnelSchema';
import { devKey, SIG_KEYS } from '@/lib/signals/plan';
import { FLASH_KEYS } from '@/lib/signals/earningsFlash';
import { campaignMarks, nightMark } from './nightFeature';
import { wantsPush } from './prefs';

export function trialCampaignDay(now: number) {
  const day = etDay(new Date(now));
  const tomorrow = addDaysYmd(day, 1);
  return { day, midnight: etWallToMs(day, '00:00')!, end: etWallToMs(tomorrow, '00:00')!,
    weekly: weekdayOfYmd(day) === 0 ? tomorrow : null };
}
type Day = ReturnType<typeof trialCampaignDay>;
type Device = { locale?: string; preferences?: { enabled?: boolean; morning?: boolean; closing?: boolean } | null } | null;

// Same ET date as the cron. Redis time and PTTL are sampled inside the same command as the claim.
// Last three arguments: midnight, next midnight (DST-aware), number of original claim keys.
const checkDay = `
local midnight = tonumber(ARGV[#ARGV - 2])
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
if now < midnight or now >= tonumber(ARGV[#ARGV - 1]) then return -4 end
local first = tonumber(ARGV[#ARGV]) + 1
local night = redis.call('GET', KEYS[first])
if tonumber(night) == midnight then return -4 end
`;
const checkMarks = `
local ttls = {${campaignMarks.map(mark => mark.ttl * 1000).join(',')}}
for i = 1, #ttls do
  local left = redis.call('PTTL', KEYS[first+i])
  if left == -1 or (left >= 0 and ttls[i] - left <= now - midnight) then return -4 end
end
local cap = first + #ttls + 1
for i = cap, cap + 1 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') > 0 then return -4 end
end
for i = cap + 2, #KEYS do
  if redis.call('EXISTS', KEYS[i]) == 1 then return -4 end
end
`;
// Old NIGHT lifetime claims only stored "1". Conservatively count the first live observation
// as today and keep the lifetime claim. Dry runs must never migrate a mark.
const previewGuard = checkDay + "if night == '1' then return -4 end\n" + checkMarks;
const liveGuard = checkDay + "if night == '1' then redis.call('SET', KEYS[first], midnight, 'KEEPTTL'); return -4 end\n" + checkMarks;

function deviceMarks(day: Day, token: string, device: Device) {
  const dev = devKey(token);
  const keys = [nightMark(token), ...campaignMarks.map(mark => mark.key(token)),
    SIG_KEYS.cap(day.day, dev), FLASH_KEYS.cap(day.day, dev)];
  if (wantsPush(device, 'closing')) keys.push(`push:sent:closing:${day.day}`);
  if (wantsPush(device, 'morning')) {
    keys.push(`push:sent:morning:${day.day}`);
    if (day.weekly) {
      const locale = device?.locale === 'ko' || device?.locale === 'ja' ? device.locale : 'en';
      keys.push(`push:sent:weekly:${day.weekly}:${locale}`, `push:lock:weekly:${day.weekly}:${locale}`);
    }
  }
  return keys;
}

export async function availableAfterCampaigns<T extends { token: string; tokenRec: Device }>(
  redis: Redis, day: Day | null, candidates: T[], dry: boolean, skip: (reason: string) => void,
): Promise<T[]> {
  if (!day || candidates.length === 0) return candidates;
  const pipe = redis.pipeline();
  const script = (dry ? previewGuard : liveGuard) + 'return 1';
  for (const { token, tokenRec } of candidates) {
    pipe.eval(script, deviceMarks(day, token, tokenRec), [day.midnight, day.end, 0]);
  }
  const results = await pipe.exec<number[]>();
  return candidates.filter((_, i) => {
    if (results[i] === 1) return true;
    skip('campaign_today');
    return false;
  });
}

export async function claimAfterCampaigns(redis: Redis, day: Day | null, token: string, device: Device,
  script: string, keys: string[], args: string[]) {
  if (!day) return Number(await redis.eval(script, keys, args));
  return Number(await redis.eval(liveGuard + script, [...keys, ...deviceMarks(day, token, device)],
    [...args, day.midnight, day.end, keys.length]));
}
