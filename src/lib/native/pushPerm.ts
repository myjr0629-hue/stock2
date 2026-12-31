// ============================================================================
// 푸시 알림 OS 권한 «읽기만» (2026-11-18 체험자 알림 다시 묻기) — 묻지 않는다(requestPermissions 는 부르지 않는다)
//   네이티브가 아니거나 플러그인이 없거나 던지면 'unknown' — 허용/거절로 추정하지 않는다.
// ============================================================================
import { normPerm, type PermState } from '@/lib/app/trialPushOptIn';

export async function checkPushPerm(): Promise<PermState> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return 'unknown';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // @ts-ignore — @capacitor/push-notifications is installed at native build time
    const PushMod: any = await import('@capacitor/push-notifications');
    // 플러그인이 응답하지 않으면 3초 뒤 'unknown'(판정기가 멈춰 서지 않게)
    const r = await Promise.race([
      PushMod.PushNotifications.checkPermissions(),
      new Promise<null>((res) => setTimeout(() => res(null), 3_000)),
    ]);
    return normPerm(r);
  } catch {
    return 'unknown';
  }
}

// ── iOS «조용히 배달»(provisional) — 2026-12-31 ─────────────────────────────
//   첫 실행 [나중에]를 고른 iOS 기기는 알림이 배너·소리 없이 알림 센터에만 쌓인다. Capacitor 는 이 상태도 'granted' 로 읽어 다시 물을 길이 없었다.
//   QuietPush.requestProvisional 은 이미 정해진 상태면 창 없이 지금 상태만 돌려준다 → 'granted' 일 때만 불러 구분한다(미결정 기기를 바꾸지 않는다).
//   묻는 쪽은 lib/native/pushLoud.ts.
export async function readQuiet(): Promise<boolean> {
  const { Capacitor } = await import('@capacitor/core');
  if (Capacitor.getPlatform() !== 'ios' || !Capacitor.isPluginAvailable('QuietPush')) return false;
  const plugin = Capacitor.registerPlugin<{ requestProvisional(): Promise<{ status?: string }> }>('QuietPush');
  const r = await Promise.race([plugin.requestProvisional(), new Promise<null>((res) => setTimeout(() => res(null), 3_000))]);
  return r?.status === 'provisional';
}

/** checkPushPerm 과 같되 «조용히 배달»은 아직 물을 수 있는 상태('prompt')로 읽는다 */
export async function checkPushPermLoud(): Promise<PermState> {
  const perm = await checkPushPerm();
  if (perm !== 'granted') return perm;
  try { return (await readQuiet()) ? 'prompt' : perm; } catch { return perm; }
}
