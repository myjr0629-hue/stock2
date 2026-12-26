/** «{종목} max pain» 검색이 오는 종목 — 맥스페인 설명 화면의 링크와 순위 화면의 표가 함께 쓴다(2026-12-26, 전부 현재 맥스페인이 있는 종목) */
export const MAX_PAIN_TICKERS = ['SPY', 'QQQ', 'NVDA', 'TSLA', 'AAPL', 'AMD', 'MSFT', 'AMZN', 'META', 'GOOGL', 'PLTR', 'COIN', 'MSTR', 'MARA', 'RIVN', 'SOFI', 'SMCI', 'NOK', 'NIO', 'IONQ', 'INTC', 'TSM', 'SMH', 'GLD'];

/** (가격−맥스페인)/맥스페인 %, 소수 한 자리. 둘 중 하나라도 없으면 null */
export function maxPainGap(price: number | null | undefined, maxPain: number | null | undefined): number | null {
  if (price == null || maxPain == null || !(price > 0) || !(maxPain > 0)) return null;
  const v = Math.round((price / maxPain - 1) * 1000) / 10;
  return v === 0 ? 0 : v;
}
