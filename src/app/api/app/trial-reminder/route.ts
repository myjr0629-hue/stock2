import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { TRIAL_REMINDER_ON_KEY, trialSwitchOn } from '@/lib/app/trialReminder';

export const dynamic = 'force-dynamic';

export async function GET() {
  const on = await withinDeadline(async () => trialSwitchOn(await Redis.fromEnv().get(TRIAL_REMINDER_ON_KEY)), 300)
    .catch(() => false);
  return Response.json({ on }, { headers: { 'cache-control': 'no-store' } });
}
