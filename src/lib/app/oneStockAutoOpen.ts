import type { OneStockSession, StockCard } from './oneStock';

export const ONE_STOCK_AUTO_OPEN_KEY = 'signumhq.app.oneStock.autoOpen.v1';

// 푸시·위젯은 실제 경로 변경보다 먼저 도착한다. 언어 변경으로 재마운트해도 목적지를 보존한다.
let directedLaunch = false;
let widgetChecked = false;
let pushListening = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());
export function noteOneStockDestination() { directedLaunch = true; changed(); }
export function noteWidgetLaunchChecked() { widgetChecked = true; changed(); }
export function setPushListening(active: boolean) { pushListening = active; changed(); }
export function launchStatus() {
  return directedLaunch ? 'directed' : widgetChecked && pushListening ? 'plain' : 'pending';
}
export function subscribeLaunch(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export type AutoOpenCard = { card: StockCard | null; open: (ticker: string) => void };
export const autoOpenCardReady = new WeakMap<OneStockSession, (candidate?: AutoOpenCard) => void>();
