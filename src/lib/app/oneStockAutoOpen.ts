import type { OneStockSession, StockCard } from './oneStock';

export const ONE_STOCK_AUTO_OPEN_KEY = 'signumhq.app.oneStock.autoOpen.v1';

// 푸시·위젯은 실제 경로 변경보다 먼저 도착한다. 언어 변경으로 재마운트해도 목적지를 보존한다.
let directedLaunch = false;
export function noteOneStockDestination() { directedLaunch = true; }
export function hasOneStockDestination() { return directedLaunch; }

export const autoOpenCardReady = new WeakMap<OneStockSession, (card: StockCard | null, open: (ticker: string) => void) => void>();
