export const WEEK_TAP = 'signumhq.codeuserWeek.tap';

export function weekTapPending() {
  try {
    const age = Date.now() - Number(sessionStorage.getItem(WEEK_TAP));
    return age >= 0 && age < 120_000;
  } catch { return false; }
}

export function markWeekTap() {
  try { sessionStorage.setItem(WEEK_TAP, String(Date.now())); } catch { /* navigation still works */ }
  document.dispatchEvent(new Event(WEEK_TAP));
}
