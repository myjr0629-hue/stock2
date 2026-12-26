/** SEC 신고의 «티커 없음» 표기 — 비상장 발행사는 'N/A'·'NONE'·빈값으로 온다(NA 는 실제 상장 티커라 넣지 않는다). */
export function isUnlistedTicker(t: unknown): boolean {
  return typeof t !== 'string' || ['', 'N/A', 'NONE', 'NULL', '-'].includes(t.trim().toUpperCase());
}

/** 내부자 신고를 묶는 «회사» 열쇠 — 상장사는 티커, 티커가 없으면 회사명(서로 다른 비상장 회사를 'N/A' 하나로 합치지 않는다) */
export function issuerKey(r: { ticker?: unknown; company?: unknown }): string | null {
  if (!isUnlistedTicker(r.ticker)) return String(r.ticker);
  const name = typeof r.company === 'string' ? r.company.trim().toUpperCase().replace(/[.,]/g, '').replace(/\s+/g, ' ') : '';
  return name ? `N/A:${name}` : null;
}
