/**
 * 맥스페인 거리(%) = (현재가 − 맥스페인) ÷ 현재가 × 100. 양수는 현재가가 위, 음수는 아래.
 * 분모는 감마플립 거리(lib/gammaFlipDistance)·내 종목 한 줄(watchlistAiLine distPct)과 같은 «현재가» — 화면마다 숫자가 갈리지 않는다.
 * 유효한 양수 가격이 없으면 null(거리 0 과 구분).
 */
export function maxPainGapPct(price: number | null | undefined, maxPain: number | null | undefined): number | null {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0
    || typeof maxPain !== 'number' || !Number.isFinite(maxPain) || maxPain <= 0) return null;
  return ((price - maxPain) / price) * 100;
}
