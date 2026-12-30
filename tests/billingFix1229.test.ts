// 체험 뒤 결제가 실패한 사람에게 «갱신을 껐다»며 정가 결제 화면을 띄우던 것(2026-12-28 미국 안드로이드 실측) → 결제 수단 안내
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRO_ANNUAL_PRODUCT_ID, PRO_MONTHLY_PRODUCT_ID } from '../src/config/iap';
import { BILLING_FIX_KEY, billingFixCopy, billingFixPeriod, canShowPaid, consentFixCopy, markPaidShown, paidMonthlyPeriod } from '../src/lib/app/paidRenewalOff';
import { trialRenewalOffNotice } from '../src/lib/app/trialRenewalOff';
import { trialFromSubscriber } from '../src/lib/push/trialVerify';
import { trialPushContent } from '../src/lib/push/trialPush';
import { isFunnelStage } from '../src/lib/app/funnelSchema';

const now = Date.parse('2026-12-28T18:00:00Z'), day = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
const PLAY = PRO_MONTHLY_PRODUCT_ID + ':monthly';
const info = (c: Record<string, unknown> = {}, grace: number | null = now + 6 * day) => {
  const pro = { isActive: true, periodType: 'TRIAL', willRenew: false, ownershipType: 'PURCHASED', isSandbox: false, store: 'PLAY_STORE', productIdentifier: PLAY,
    latestPurchaseDate: iso(now - 8 * day), expirationDate: iso(now - day), billingIssueDetectedAt: iso(now - 3600000), billingIssueDetectedAtMillis: now - 3600000, ...c };
  return { entitlements: { active: { pro }, all: { pro } }, activeSubscriptions: [pro.productIdentifier],
    subscriptionsByProductIdentifier: { [pro.productIdentifier as string]: { gracePeriodExpiresDate: grace === null ? null : iso(grace) } } } as any;
};

test('결제 실패 유예 중이면 갱신 꺼짐 안내는 없고 결제 수단 안내가 대상', () => {
  for (const kind of [undefined, { early: null }]) assert.equal(trialRenewalOffNotice(info(), 'android', now, null, undefined, kind), null);
  assert.deepEqual(billingFixPeriod(info(), 'android', now), { store: 'PLAY_STORE', period: `billing:PLAY_STORE:${now + 6 * day}`, expiresAt: now + 6 * day, billing: { productId: PRO_MONTHLY_PRODUCT_ID } });
  assert.ok(billingFixPeriod(info({ periodType: 'NORMAL', store: 'APP_STORE', productIdentifier: PRO_ANNUAL_PRODUCT_ID }), 'ios', now), '유료·연간·아이폰도');
  assert.equal(billingFixPeriod(info({ expirationDate: iso(now + 3 * day) }, null), 'android', now)?.expiresAt, now + 3 * day, '스토어가 만료일 자체를 늘린 경우');
  assert.equal(paidMonthlyPeriod(info({ periodType: 'NORMAL', expirationDate: iso(now + day) }), 'android', now), null);
});

test('결제 문제가 없거나 유예가 끝났거나 다른 스토어면 없음, 실제 해지 안내는 그대로', () => {
  const ok = { billingIssueDetectedAt: null, billingIssueDetectedAtMillis: null };
  assert.equal(billingFixPeriod(info(ok), 'android', now), null);
  assert.equal(trialRenewalOffNotice(info({ ...ok, expirationDate: iso(now + 6 * day) }), 'android', now, null, undefined, { early: null })?.kind, 'early');
  for (const bad of [{ isActive: false }, { ownershipType: 'FAMILY_SHARED' }, { isSandbox: true }]) assert.equal(billingFixPeriod(info(bad), 'android', now), null);
  assert.equal(billingFixPeriod(info({}, now - 1), 'android', now), null);
  assert.equal(billingFixPeriod(info(), 'ios', now), null);
  assert.equal(billingFixPeriod(null, 'android', now), null);
});

test('하루 한 번, 다음 날 아직이면 다시', () => {
  const v = new Map<string, string>(), s = { getItem: (k: string) => v.get(k) ?? null, setItem: (k: string, x: string) => void v.set(k, x) };
  const t = billingFixPeriod(info(), 'android', now)!;
  assert.ok(markPaidShown(s, t, now)); assert.ok(v.get(BILLING_FIX_KEY));
  assert.equal(canShowPaid(s, t, now + 60000), false);
  assert.equal(canShowPaid(s, t, now + day), true);
  assert.equal(canShowPaid(s, t, now + 7 * day), false, '유예가 끝나면 없음');
});

test('서버 알림: 결제 실패는 결제 수단 문구, 해지는 예전 문구', () => {
  const sub = (x: object) => ({ subscriber: { entitlements: { pro: { product_identifier: PRO_MONTHLY_PRODUCT_ID, expires_date: iso(now - day), grace_period_expires_date: iso(now + 6 * day), purchase_date: iso(now - 8 * day) } },
    subscriptions: { [PRO_MONTHLY_PRODUCT_ID]: { period_type: 'trial', store: 'play_store', expires_date: iso(now - day), grace_period_expires_date: iso(now + 6 * day), purchase_date: iso(now - 8 * day), ...x } } } });
  assert.equal(trialFromSubscriber(sub({ billing_issues_detected_at: iso(now) }), now)?.billingIssue, true);
  assert.equal('billingIssue' in trialFromSubscriber(sub({ unsubscribe_detected_at: iso(now), billing_issues_detected_at: iso(now) }), now)!, false);
  for (const locale of ['ko', 'en', 'ja'] as const) {
    const a = trialPushContent({ locale, expiresAt: now + 6 * day, billingIssue: true }), b = trialPushContent({ locale, expiresAt: now + 6 * day });
    assert.notEqual(a.title, b.title); assert.ok(a.title.length <= 48 && a.body.length <= 110, locale);
    const c = billingFixCopy(locale, now + 6 * day);
    assert.ok(c.title && c.body && c.manage && c.close);
  }
  assert.ok(isFunnelStage('bill_fix_show') && isFunnelStage('bill_fix_manage'));
});

test('한국 스토어 체험만 유료 전환 동의까지 안내한다', () => {
  const ios = { store: 'APP_STORE', productIdentifier: PRO_MONTHLY_PRODUCT_ID };
  const consent = (c: object, country?: string | null, on = 'ios') => billingFixPeriod(info({ ...ios, ...c }), on, now, country)?.billing?.consent;
  assert.equal(consent({}, 'KOR'), true); assert.equal(consent({}, 'KR'), true);
  assert.equal(consent({ store: 'PLAY_STORE' }, 'KR', 'android'), true);
  for (const c of ['USA', 'JPN', '', null, undefined]) assert.equal(consent({}, c), undefined);
  assert.equal(consent({ periodType: 'NORMAL' }, 'KOR'), undefined);
  assert.equal(billingFixPeriod(info(ios), 'ios', now, 'KOR')?.period, billingFixPeriod(info(ios), 'ios', now)?.period, '표시 기록 열쇠는 그대로');
  assert.match(consentFixCopy('ko').body, /유료 전환 동의/);
  for (const l of ['ko', 'en', 'ja']) { const c = consentFixCopy(l); assert.ok(c.title && c.manage && c.close && !/[%₩$¥\d월]/.test(c.body.replace('7日',''))); }
  for (const locale of ['ko', 'en', 'ja'] as const) for (const consent of ['grace', 'ended'] as const) { const a = trialPushContent({ locale, expiresAt: now + 6 * day, billingIssue: true, consent }); assert.ok(!/\d/.test(a.title + a.body), '날짜를 약속하지 않는다'); assert.ok(a.title.length <= 48 && a.body.length <= 110, locale + a.body.length); }
});
