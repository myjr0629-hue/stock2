// Only a current successful gate response can enable the promise. Never restore
// it from the gate's persistent fallback cache or from an older in-flight read.
let generation = 0;
let enabled = false;
const listeners = new Set<() => void>();
export const reminderEnabled = () => enabled;
export function subscribeReminder(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function publish(on: boolean) {
  if (enabled === on) return;
  enabled = on;
  listeners.forEach(notify => notify());
}
export function beginReminderConfigRead() {
  const turn = ++generation;
  publish(false);
  return (response?: Response) => {
    if (turn === generation) publish(response?.ok === true && response.headers?.get('x-trial-reminder') === '1');
  };
}
