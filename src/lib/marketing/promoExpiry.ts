/** 애플 만료일과 유효 판정의 단일 정의. 표시는 기존 관례대로 애플 만료일의 전날이다. */
function expiry(appleMidnight: string) {
  const appleExpiresAt = Date.parse(appleMidnight);
  return { appleExpiresAt, validUntil: appleExpiresAt };
}

const DEFAULT_EXPIRY = expiry('2026-10-31T00:00:00-07:00');
const CODE_EXPIRY = new Map([
  // 애플은 만료일 0시(PST)에 이미 끈다 — 12/31 07:45 PST 실측에서 12/31 만료 코드가 전부 꺼져 있었다. 하루를 더 주지 않는다.
  ['SIGNUMPRO', expiry('2026-12-31T00:00:00-08:00')],
  // 2027년 선물·공유 링크용(GIFT_PROMO_CODE) — SIGNUMPRO 가 끝나도 «친구에게 1개월 선물» 카드가 사라지지 않게 미리 바꿔 끼운다.
  ['SIGNUMHQPRO', expiry('2027-06-15T00:00:00-07:00')],
]);

export function promoExpiry(raw: string | null) {
  return CODE_EXPIRY.get((raw || '').trim().toUpperCase()) ?? DEFAULT_EXPIRY;
}

/** 날짜 값만 만든다. 영어 쿠폰 부제의 NBSP와 카드의 일반 공백을 각각 유지한다. */
export function promoExpiryDate(raw: string | null, lang: 'ko' | 'en' | 'ja', space = ' '): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(promoExpiry(raw).appleExpiresAt);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value);
  // 달력 날짜에서 하루를 빼므로 호스트 시간대·서머타임 전환에 영향받지 않는다.
  const day = new Date(Date.UTC(part('year'), part('month') - 1, part('day') - 1));
  if (lang !== 'en') return `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
  const month = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(day);
  return `${month}${space}${day.getUTCDate()}`;
}
