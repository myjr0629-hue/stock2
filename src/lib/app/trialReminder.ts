export const TRIAL_D1_ON_KEY = 'trial-d1-push:on';
export const TRIAL_REMINDER_ON_KEY = 'trial-reminder:on';

// Upstash may deserialize the Redis string "1" as a number.
export const trialSwitchOn = (value: unknown) => value === '1' || value === 1;
