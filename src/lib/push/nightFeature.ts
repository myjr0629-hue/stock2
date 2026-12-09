import type { Redis } from '@upstash/redis';
import { etWallToMs, weekdayOfYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { devKey } from '@/lib/signals/plan';
import { ANN_KEYS, ANN_DEV_TTL_S } from './announce';
import { BF_KEYS, BF_SENT_TTL_S, bfDevKey } from './bfPush';
import { COMEBACK_SENT_TOKEN_KEY, COMEBACK_SENT_TTL_S } from './comebackPush';
import { TRIAL_PUSH_SENT_KEY, TRIAL_PUSH_SENT_TTL_S } from './trialPush';
import { TRIAL_VALUE_SENT_KEY, TRIAL_VALUE_SENT_TTL_S } from './trialValuePush';
import { nextPreviewWeek } from './weeklyPreview';

export const NIGHT_COPY = {
  ko: { title: '미국 주식 야간 세션 가격', body: '지금(한국 낮) 거래 중인 나스닥 야간 가격을 종목 화면 NIGHT 칸에서 확인하세요.' },
  ja: { title: '米国株の夜間セッション価格', body: '日本の昼間に取引中のナスダック夜間価格を、銘柄画面のNIGHT欄で確認できます。' },
};
export type NightLocale = keyof typeof NIGHT_COPY;
export type NightDevice = { token: string; platform: 'ios' | 'android' };
export const nightMark = (token: string) => `push:sent:night:${devKey(token)}`;

// 기존 캠페인은 자리 잡을 때 고정 TTL을 한 번 설정한다. 남은 TTL로 ET 자정 이후의 자리만 거른다.
export const campaignMarks = [
  { key: (t: string) => ANN_KEYS.dev(devKey(t)), ttl: ANN_DEV_TTL_S },
  { key: TRIAL_PUSH_SENT_KEY, ttl: TRIAL_PUSH_SENT_TTL_S }, // D-2 and d5 share this marker.
  { key: (t: string) => TRIAL_VALUE_SENT_KEY('d1', t), ttl: TRIAL_VALUE_SENT_TTL_S },
  { key: (t: string) => TRIAL_VALUE_SENT_KEY('d3', t), ttl: TRIAL_VALUE_SENT_TTL_S },
  { key: (t: string) => TRIAL_VALUE_SENT_KEY('d6', t), ttl: TRIAL_VALUE_SENT_TTL_S },
  { key: COMEBACK_SENT_TOKEN_KEY, ttl: COMEBACK_SENT_TTL_S },
  { key: (t: string) => BF_KEYS.sent('a', bfDevKey(t)), ttl: BF_SENT_TTL_S },
  { key: (t: string) => BF_KEYS.sent('b', bfDevKey(t)), ttl: BF_SENT_TTL_S },
];

const eligibleLua = `
  local midnight = tonumber(ARGV[1])
  local weeklyKeys = tonumber(ARGV[2])
  for i = 1, weeklyKeys do
    if redis.call('EXISTS', KEYS[i]) == 1 then return {} end
  end
  local time = redis.call('TIME')
  local elapsed = time[1] * 1000 + math.floor(time[2] / 1000) - midnight
  local stride = 1 + #ARGV - 2
  local selected = {}
  for first = weeklyKeys + 1, #KEYS, stride do
    local available = redis.call('EXISTS', KEYS[first]) == 0
    for j = 1, stride - 1 do
      if not available then break end
      local left = redis.call('PTTL', KEYS[first + j])
      local ttl = tonumber(ARGV[2 + j])
      if left == -1 or (left >= 0 and ttl - left <= elapsed) then available = false end
    end
    if available then
      table.insert(selected, (first - weeklyKeys - 1) / stride + 1)
    end
  end
`;
const claimLua = eligibleLua + `
  for _, i in ipairs(selected) do
    redis.call('SET', KEYS[weeklyKeys + 1 + (i - 1) * stride], ARGV[1])
  end
  return selected
`;

export function nightDay(now: number, locale: NightLocale) {
  const day = etDateOf(now);
  const midnight = etWallToMs(day, '00:00');
  if (midnight === null) throw Error('invalid ET date');
  // 주간 기록은 일요일 발송분의 주·언어 단위다. 개별 기기 성공 여부는 저장하지 않는다.
  const week = weekdayOfYmd(day) === 0 ? nextPreviewWeek(now).start : null;
  const weeklyKeys = week ? [`push:sent:weekly:${week}:${locale}`, `push:lock:weekly:${week}:${locale}`] : [];
  return { day, midnight, weeklyKeys };
}

export async function selectNightDevices(redis: Redis, devices: NightDevice[], day: ReturnType<typeof nightDay>, claim: boolean) {
  const keys = [...day.weeklyKeys];
  for (const { token } of devices) keys.push(nightMark(token), ...campaignMarks.map(mark => mark.key(token)));
  const args = [day.midnight, day.weeklyKeys.length, ...campaignMarks.map(mark => mark.ttl * 1000)];
  const indices = claim ? await redis.eval<number[], number[]>(claimLua, keys, args)
    : await redis.evalRo<number[], number[]>(eligibleLua + 'return selected', keys, args);
  return indices.map(i => devices[i - 1]);
}
