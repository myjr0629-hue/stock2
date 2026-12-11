import { etDay, type FunnelPlatform } from './funnelSchema';
import { fetchResponseWithDeadline } from './requestDeadline';
import { trackFunnel } from './funnelBeacon';

const COHORT = 'signumhq.return2.cohort.v1';
const SESSION = 'signumhq.return2.launch.v1';
const WINDOW = 72 * 3600_000;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Stage = 'return2_enrolled' | 'return2_open_72h';

async function switchOn() {
  const r = await fetchResponseWithDeadline('/api/app/return2-metrics', 2500, { cache: 'no-store' });
  return r.ok && (await r.json()).on === true;
}

// The launch marker stays inside this WebView. A locale reload shares sessionStorage,
// a cold start opens a new session, and a long background interval rotates the marker.
export function createReturn2(enabled = switchOn, send: (stage: Stage, cohort: string) => boolean | Promise<boolean> | undefined = (stage, cohort) =>
  trackFunnel(stage, { src: 'app', cohort })) {
  let left: number | null = null;
  let permission = false;
  let opening = false;
  const launch = (session: Store, rotate = false) => {
    let id = rotate ? null : session.getItem(SESSION);
    if (!id) {
      id = crypto.randomUUID();
      session.setItem(SESSION, id);
    }
    return id;
  };
  return {
    permission(active: boolean) { permission = active; left = null; },
    leave(now = Date.now()) { if (!permission) left ??= now; },
    async enroll(store: Store | null, session: Store | null, platform: FunnelPlatform, now = Date.now()) {
      if (!store || !session || platform === 'web') return;
      try {
        if (store.getItem(COHORT)) return;
        if (!await enabled() || store.getItem(COHORT)) return;
        const record = { at: now, day: etDay(new Date(now)), platform, launch: launch(session) };
        store.setItem(COHORT, JSON.stringify(record));
        send('return2_enrolled', record.day);
      } catch { /* storage or switch unavailable */ }
    },
    async enter(store: Store | null, session: Store | null, platform: FunnelPlatform, now = Date.now()) {
      if (!store || !session || platform === 'web' || opening) return;
      const rotate = left !== null && now - left > 30 * 60_000;
      left = null;
      try {
        const raw = store.getItem(COHORT);
        if (!raw || raw === 'done') return;
        const record = JSON.parse(raw);
        if (record.platform !== platform || !Number.isFinite(record.at) || now < record.at) return;
        if (record.launch === launch(session, rotate)) return;
        if (now - record.at > WINDOW || record.day !== etDay(new Date(record.at))) return;
        opening = true;
        if (await enabled() && store.getItem(COHORT) === raw && await send('return2_open_72h', record.day))
          store.setItem(COHORT, 'done');
      } catch { /* telemetry must not affect onboarding */ }
      finally { opening = false; }
    },
  };
}
export const return2 = createReturn2();
