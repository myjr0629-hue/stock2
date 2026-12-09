import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { TRIAL_REMINDER_ON_KEY, trialSwitchOn } from '@/lib/app/trialReminder';

// Both native cohorts already read their gate configuration. Read the cron's
// own Redis in parallel and omit the header on missing, slow or failed reads.
export async function withTrialReminder<T extends Response>(gate: Promise<T>): Promise<T> {
  const enabled = withinDeadline(async () => {
    if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) return false;
    return trialSwitchOn(await Redis.fromEnv().get(TRIAL_REMINDER_ON_KEY));
  }, 300).catch(() => false);
  const [response, on] = await Promise.all([gate, enabled]);
  if (response.ok && on) response.headers.set('x-trial-reminder', '1');
  return response;
}
