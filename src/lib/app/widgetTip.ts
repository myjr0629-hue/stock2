// 홈 화면 위젯 안내 한 줄 — 위젯이 들어 있는 앱에서만, 아직 안 쓰는 기기에만(1/1).
// 닫거나 위젯으로 한 번 들어오면 다시 나오지 않고, 그대로 둬도 처음 본 날부터 14일 뒤 사라진다.
import { WIDGET_PLUGIN_NAME } from './widgetBridge';

export const WIDGET_TIP_KEY = 'signumhq.app.widgetTip.v1';   // 'done' | 처음 본 시각(ms)
export const WIDGET_TIP_DAYS = 14;

type Cap = { isNativePlatform?: () => boolean; isPluginAvailable?: (n: string) => boolean; getPlatform?: () => string };

/** 위젯이 든 앱이면 플랫폼, 웹·옛 앱이면 null */
export function widgetShell(): 'ios' | 'android' | null {
  try {
    const c = (window as unknown as { Capacitor?: Cap }).Capacitor;
    if (!c?.isNativePlatform?.() || !c.isPluginAvailable?.(WIDGET_PLUGIN_NAME)) return null;
    const p = c.getPlatform?.();
    return p === 'ios' || p === 'android' ? p : null;
  } catch { return null; }
}

/** 지금 보여도 되나. 처음이면 본 시각을 적는다. 저장소를 못 쓰면 보이지 않는다(닫아도 계속 나오게 되므로) */
export function widgetTipDue(now = Date.now()): boolean {
  try {
    const v = window.localStorage.getItem(WIDGET_TIP_KEY);
    if (v === 'done') return false;
    const at = Number(v);
    if (v && Number.isFinite(at)) return now - at < WIDGET_TIP_DAYS * 86_400_000;
    window.localStorage.setItem(WIDGET_TIP_KEY, String(now));
    return window.localStorage.getItem(WIDGET_TIP_KEY) === String(now);
  } catch { return false; }
}

export function endWidgetTip() {
  try { window.localStorage.setItem(WIDGET_TIP_KEY, 'done'); } catch { /* 다음에 다시 */ }
}
