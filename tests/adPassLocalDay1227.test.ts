import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { GATE_AD_BACK } from '../src/lib/app/gateValue';
import { gateFunnelDetail } from '../src/lib/app/funnelSchema';
import { adPassDay, adPassGranted, adPassUsedBefore, canOfferAdPass, completedAdPassAds, confirmReducedRequirement, nextAdPassMidnight,
  recordAdPassReward, recordGateCancel, recordGateView } from '../src/lib/app/hardGateAdPass';

const KEY = 'signumhq.app.hardGate.adPass.';
function device(t: TestContext, tz: string, at: string) {
  const zone = process.env.TZ;
  process.env.TZ = tz;
  let now = Date.parse(at);
  t.mock.method(Date, 'now', () => now);
  const saved = new Map<string, string>();
  Object.assign(globalThis, { document: new EventTarget(), window: { localStorage: {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
  } } });
  t.after(() => {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document');
  });
  return { saved, go: (next: string) => { now = Date.parse(next); } };
}
const watch = () => recordAdPassReward({ day: adPassDay(), required: 1 }, 'hard_gate_all');

// [기기 시간대, 받은 때, 아직 되는 마지막 순간, 끝나는 때]
for (const [tz, got, last, end] of [
  ['Asia/Seoul', '2026-12-28T13:00:00+09:00', '2026-12-28T23:59:59+09:00', '2026-12-29T00:00:00+09:00'],
  ['Asia/Seoul', '2026-12-28T15:00:00+09:00', '2026-12-28T23:59:59+09:00', '2026-12-29T00:00:00+09:00'],
  ['Asia/Tokyo', '2026-07-01T00:00:00+09:00', '2026-07-01T23:59:59+09:00', '2026-07-02T00:00:00+09:00'],
  ['America/New_York', '2026-12-28T09:00:00-05:00', '2026-12-28T23:59:59-05:00', '2026-12-29T00:00:00-05:00'],
  ['America/Los_Angeles', '2026-12-28T20:00:00-08:00', '2026-12-28T23:59:59-08:00', '2026-12-29T00:00:00-08:00'],
  ['America/New_York', '2027-03-14T00:30:00-05:00', '2027-03-14T23:59:59-04:00', '2027-03-15T00:00:00-04:00'],
] as const) {
  test(`${tz} ${got} 에 받은 이용권은 그날 끝까지만`, t => {
    const { go } = device(t, tz, got);
    assert.equal(watch(), 'granted');
    assert.equal(nextAdPassMidnight(Date.now()), Date.parse(end));
    go(last);
    assert.equal(adPassGranted(adPassDay()), true);
    assert.equal(watch(), 'failed', '하루에 한 번만 받는다');
    go(end);
    assert.equal(adPassGranted(adPassDay()), false);
    assert.equal(canOfferAdPass(adPassDay()), false, '새 날은 다시 두 번째 노출이나 결제 취소 뒤부터');
  });
}

test('한국 14시(동부 자정)에는 노출·취소·편수 진행·이용권이 모두 그대로이고 자정에 함께 바뀐다', t => {
  const { go } = device(t, 'Asia/Seoul', '2026-12-28T13:59:00+09:00');
  recordGateView(adPassDay());
  assert.equal(canOfferAdPass(adPassDay()), false);
  assert.equal(recordAdPassReward({ day: adPassDay(), required: 2 }, 'hard_gate_all'), 'progress');
  go('2026-12-28T14:01:00+09:00');
  recordGateView(adPassDay());
  assert.equal(canOfferAdPass(adPassDay()), true, '같은 날 두 번째 노출');
  assert.equal(completedAdPassAds(adPassDay()), 1);
  assert.equal(recordAdPassReward({ day: adPassDay(), required: 2 }, 'hard_gate_all'), 'granted');
  const day = adPassDay();
  go('2026-12-29T00:00:00+09:00');
  assert.equal(recordAdPassReward({ day, required: 1 }, 'hard_gate_all'), 'failed', '전날 시작한 광고');
  assert.equal(completedAdPassAds(adPassDay()), 0);
  recordGateCancel();
  assert.equal(canOfferAdPass(adPassDay()), true);
});

test('바꾸기 전에 받은 동부 날짜 값은 예전처럼 동부 자정까지만 — 한국에서 끊기지도, 늘지도 않는다', t => {
  const { saved, go } = device(t, 'Asia/Seoul', '2026-12-28T10:00:00+09:00');
  saved.set(KEY + 'granted', '2026-12-27');
  assert.equal(adPassGranted(adPassDay()), true);
  go('2026-12-28T14:00:00+09:00');
  assert.equal(adPassGranted(adPassDay()), false);
  saved.set(KEY + 'progress', JSON.stringify({ day: '2026-12-28', completed: 1, src: 'hard_gate_all' }));
  assert.equal(confirmReducedRequirement({ day: adPassDay(), required: 1 }), 'hard_gate_all');
  go('2026-12-29T00:00:00+09:00');
  assert.equal(adPassGranted(adPassDay()), false);
});

test('미국 서부의 예전 값은 새 날로 이월하지 않는다', t => {
  const { saved, go } = device(t, 'America/Los_Angeles', '2026-12-27T21:30:00-08:00');
  saved.set(KEY + 'granted', '2026-12-28');
  assert.equal(adPassGranted(adPassDay()), true);
  go('2026-12-28T21:00:00-08:00');
  assert.equal(adPassGranted(adPassDay()), false);
});

test('이용권을 보는 모든 화면은 같은 하루를 쓰고, 별도 규칙인 관문 할인만 동부 날짜 그대로다', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  for (const file of ['AppFirstRunOnboarding.tsx', 'Day0TrialPaywall.tsx', 'ReofferPaywall.tsx', 'useOneStock.ts', 'useReverse24Offer.tsx', 'useHardGateAdPass.ts']) {
    const source = readFileSync('src/components/app/' + file, 'utf8');
    const reads = source.match(/adPassGranted\([^)]*\)?/g) ?? [];
    assert.ok(reads.length, file);
    assert.ok(reads.every(call => call === 'adPassGranted(adPassDay()' || call === 'adPassGranted(today)'), file);
  }
  assert.doesNotMatch(readFileSync('src/services/gateExitOffer.ts', 'utf8'), /adPassDay/);
});

test('광고로 하루 이용한 적 — 받은 날은 아니고 다음 날부터, 받은 적 없거나 값이 깨지면 아니다', t => {
  const { saved, go } = device(t, 'Asia/Seoul', '2026-12-31T09:00:00+09:00');
  assert.equal(adPassUsedBefore(), false, '받은 적 없음');
  assert.equal(watch(), 'granted'); assert.equal(adPassUsedBefore(), false, '오늘 이용 중');
  go('2027-01-01T00:00:00+09:00'); assert.equal(adPassUsedBefore(), true);
  go('2027-01-20T09:00:00+09:00'); assert.equal(adPassUsedBefore(), true);
  saved.set(KEY + 'granted', '2026-12-20'); assert.equal(adPassUsedBefore(), true, '예전 형식 날짜');
  saved.set(KEY + 'granted', 'x'); assert.equal(adPassUsedBefore(), false);
  Reflect.deleteProperty(globalThis, 'window'); assert.equal(adPassUsedBefore(), false, '저장소 없음');
});
test('광고 이용 경험 카드 — 세 언어 두 줄, 계측 변형', () => {
  for (const [a, b] of Object.values(GATE_AD_BACK)) { assert.ok(a.length < 60 && b.length < 60); assert.match(b, /7/); }
  assert.deepEqual(gateFunnelDetail('cta', 'hard_gate_all', 'ko', 'adback'), { locale: 'ko', variant: 'adback' });
});
