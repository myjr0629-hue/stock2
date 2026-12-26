/**
 * 표준(플로어) 피벗 — PP = (고+저+기준가)/3.
 * S3 = 저가 − 2×(고가 − PP). 부호가 뒤집히면 «지지선»이 현재가 위에 선다(12/27 수리 전 실제 화면).
 * 고가 ≥ 기준가 ≥ 저가이면 항상 S3 ≤ S2 ≤ S1 ≤ PP ≤ R1 ≤ R2 ≤ R3 — 시험 tests/pivotLevels1227.test.ts
 */
export function pivotLevels(high: number, low: number, price: number) {
  const pp = (high + low + price) / 3;
  const range = high - low;
  return {
    pp,
    r1: 2 * pp - low, r2: pp + range, r3: high + 2 * (pp - low),
    s1: 2 * pp - high, s2: pp - range, s3: low - 2 * (high - pp),
  };
}
