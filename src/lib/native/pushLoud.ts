// «조용히 배달»(provisional) iOS 기기에 배너·소리 허용을 다시 묻기 — 2026-12-31
//   이 상태에서 requestPermissions 를 부르면 iOS 가 허용 창을 띄운다(iOS 26.5 시뮬레이터 확인). 자동으로 부르지 않는다 — 사용자가 알림을 켠 순간에만.
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { return2 } from '@/lib/app/return2';
import { checkPushPerm, readQuiet } from './pushPerm';

let asking = false;
/** 사용자가 앱에서 알림을 켰다 — «조용히 배달» 기기면 iOS 허용 창을 한 번 띄운다. 그 밖의 기기·상태는 아무것도 하지 않는다. */
export async function askLoudPushIfQuiet(): Promise<'granted' | 'denied' | 'none'> {
  if (asking) return 'none';
  asking = true;
  try {
    if ((await checkPushPerm()) !== 'granted' || !(await readQuiet())) return 'none';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // @ts-ignore — @capacitor/push-notifications is installed at native build time
    const PushMod: any = await import('@capacitor/push-notifications');
    return2.permission(true);
    let receive: unknown;
    try { receive = (await PushMod.PushNotifications.requestPermissions())?.receive; } finally { return2.permission(false); }
    const out = receive === 'granted' ? 'granted' : 'denied';
    trackFunnel('onb_perm', { src: out === 'granted' ? 'onb_loud' : 'onb_loudno' });
    return out;
  } catch { return 'none'; } finally { asking = false; }
}
