import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isEndedPromoCode, isLivePromoCode } from '../src/lib/marketing/linkPreview';

const at = (s: string) => Date.parse(s);

test('끝난 채널 코드는 «없는 코드», 살아 있는 동안은 그대로', () => {
  for (const c of ['NOTEJP', 'WEBPRO', 'webpro', 'XPRO', 'NAVERPRO', 'IHPRO']) {
    assert.equal(isEndedPromoCode(c, at('2026-10-30T00:00:00Z')), false, c);
    assert.equal(isEndedPromoCode(c, at('2026-12-23T00:00:00Z')), true, c);
  }
});

test('12/31까지 사는 코드는 그날이 지나야 끝난다', () => {
  for (const c of ['SIGNUMPRO', 'SAMPLEPRO']) {
    assert.equal(isEndedPromoCode(c, at('2026-12-31T23:00:00-08:00')), false, c);
    assert.equal(isEndedPromoCode(c, at('2027-01-01T00:00:01-08:00')), true, c);
  }
});

test('개인 일회용 번호·모르는 코드·빈 값은 절대 걸리지 않는다', () => {
  for (const c of ['ABCD1234EFGH5678JK', 'SOMECODE', '', null]) assert.equal(isEndedPromoCode(c, at('2028-01-01T00:00:00Z')), false, String(c));
});

test('쿠폰 화면이 열리는 코드는 끝난 코드가 아니다 · /app 이 판정을 쓴다', () => {
  for (const d of ['2026-10-20', '2026-12-23', '2027-01-02']) for (const c of ['NOTEJP', 'SIGNUMPRO', 'SAMPLEPRO']) {
    const now = at(`${d}T12:00:00Z`);
    assert.ok(!(isLivePromoCode(c, now) && isEndedPromoCode(c, now)), `${c} ${d}`);
  }
  assert.match(readFileSync('src/app/app/route.ts', 'utf8'), /hitPlatform !== 'android' && isEndedPromoCode\(rawCode\)/);
});
