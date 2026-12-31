/** 선물 코드 교체(2026-12-24): SIGNUMPRO 가 끝난 뒤에도 선물 입구가 살아 있고, 링크가 애플 적용 주소로 간다. */
import assert from 'node:assert/strict';
import { isEndedPromoCode, isLivePromoCode } from '../src/lib/marketing/linkPreview';
import { giftConfig } from '../src/lib/gift/giftConfig';
import { promoExpiryDate } from '../src/lib/marketing/promoExpiry';
import { promoCodeLimit } from '../src/lib/marketing/promoLimit';

const NEW = 'SIGNUMHQPRO', OLD = 'SIGNUMPRO';
const at = (s: string) => Date.parse(s);
for (const d of ['2026-12-24T09:00:00Z', '2027-01-02T00:00:00Z', '2027-06-15T06:59:59Z']) {
  assert.equal(isLivePromoCode(NEW, at(d)), true, d);
  assert.equal(isEndedPromoCode(NEW, at(d)), false, d);
  assert.equal(giftConfig({ GIFT_PROMO_CODE: NEW }, at(d)).live, true, d);
}
assert.equal(isLivePromoCode(NEW, at('2027-06-15T07:00:00Z')), false, '애플 만료 시각부터 닫힌다');
assert.equal(isEndedPromoCode(NEW, at('2027-06-15T07:00:00Z')), true, '만료 뒤에는 스토어 앱 화면으로');
assert.deepEqual(giftConfig({ GIFT_PROMO_CODE: OLD }, at('2027-01-02T00:00:00Z')), { live: false }, '옛 코드였다면 1월에 선물 입구가 사라졌다');
assert.equal(isLivePromoCode(OLD, at('2026-12-31T07:00:00Z')), true, '이미 나간 옛 링크는 애플 만료 직전까지 그대로');
assert.equal(giftConfig({ GIFT_PROMO_CODE: NEW, COUPON_ANDROID: '1' }, at('2027-01-02T00:00:00Z')).live && (giftConfig({ GIFT_PROMO_CODE: NEW, COUPON_ANDROID: '1' }, at('2027-01-02T00:00:00Z')) as { android: boolean }).android, false, 'Play 묶음이 끝나면 안드로이드 쿠폰은 약속하지 않는다');
assert.deepEqual([promoExpiryDate(NEW, 'ko'), promoExpiryDate(NEW, 'ja'), promoExpiryDate(NEW, 'en')], ['6/14', '6/14', 'Jun 14']);
assert.equal(promoCodeLimit(NEW), 500, '애플에 발급한 수량과 같다');
console.log('giftCode2027 통과');
