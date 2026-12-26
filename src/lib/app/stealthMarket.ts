/**
 * 은밀 점수(0~100)의 «그날 시장 중앙값» — /api/ranking?run=stealth 응답에서 읽는다.
 * 카드의 막대와 같은 지표·같은 마감일일 때만 값을 준다. 날짜가 다르거나 없으면 null(눈금 없음 · «—»).
 */
export function stealthMarketMedian(payload: unknown, cardDate: string | null | undefined): number | null {
  const b = (payload as { results?: { stealth?: { session?: unknown; marketStealth?: unknown; items?: { marketStealth?: unknown }[] } } } | null)?.results?.stealth;
  if (!b || !cardDate || b.session !== cardDate) return null;
  // 블록 값이 없는 옛 저장본(12시간)은 행에 실린 같은 값을 쓴다
  const v = b.marketStealth ?? b.items?.[0]?.marketStealth;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null;
}
