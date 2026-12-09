import { fetchResponseWithDeadline } from './requestDeadline';

export async function readTrialReminder(): Promise<boolean> {
  try {
    const response = await fetchResponseWithDeadline('/api/app/trial-reminder', 800, { cache: 'no-store' });
    return response.ok && (await response.json())?.on === true;
  } catch { return false; }
}
