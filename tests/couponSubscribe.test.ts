/**
 * «쿠폰 등록 → 사용자 확인 → 구독 → PRO» 흐름 — 코드 미확인 구매 차단·조건부 무료 안내,
 *   [계속] 뒤 순서(계측·구매·PRO 알림·다시 읽기·취소·실패) · 복귀 때 밖-구매 동기화(10분 1회·PRO 면 안 함·결제 창 중엔 안 함) ·
 *   안내 문구(한·영·일 «구독» 단계·가격은 스토어 문자열·무료 일수는 Play 프로모션 기간에만) · 쿠폰 화면 안드로이드판 «② 구독» 단계.
 * 실행: node_modules/.bin/ts-node -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/couponSubscribe.test.ts
 *
 * 번호는 전부 «가짜»다 — 진짜 Play·애플 일회용 번호·맞춤 코드 값은 저장소 어디에도 쓰지 않는다.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

// ── @capacitor/core 를 «안드로이드 앱»으로 가로챈다(redeem.ts 의 platformOf 는 부를 때 require 한다) ──
let capPlatform: 'android' | 'ios' | 'web' = 'android';
const capPath = require.resolve('@capacitor/core');
require.cache[capPath] = {
  id: capPath, filename: capPath, loaded: true,
  exports: { Capacitor: { isNativePlatform: () => capPlatform !== 'web', getPlatform: () => capPlatform } },
} as unknown as Module;

// 브라우저 흉내(최소) — 안내 시트 상태가 쓰는 document.activeElement · 화면 언어(경로)
const g = globalThis as any;
const opened: string[] = [];
g.window = { location: { pathname: '/ja/app-view/settings', href: 'https://www.signumhq.com/ja/app-view/settings', hostname: 'www.signumhq.com', search: '' }, open: (u: string) => { opened.push(u); return null; } };
g.document = { activeElement: null, body: {}, addEventListener: () => {}, visibilityState: 'visible' };

import { couponGuide, couponGuideCopy, runCouponPurchase, freeDaysNow, PLAY_FREE_DAYS, toCgLocale } from '../src/lib/app/couponGuide';
import { openRedeem, refreshProAfterRedeem, redeemIsAndroid } from '../src/lib/app/redeem';
import { foregroundProSync, shouldForegroundSync, FOREGROUND_SYNC_MIN_GAP_MS } from '../src/lib/app/foregroundProSync';
import { PLAY_PROMO_END } from '../src/lib/marketing/coupon';
import { couponHtml } from '../src/lib/marketing/couponHtml';
import { FUNNEL_STAGES } from '../src/lib/app/funnelSchema';
import { COUPON_SAFETY, couponSafetyCopy } from '../src/lib/marketing/couponSafety';

const ROOT = path.join(__dirname, '..');
const src = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const textOf = (html: string) => html.replace(/<wbr>/g, '').replace(/<[^>]+>/g, '');

let n = 0;
const t = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log(`  ✓ ${name}`); };

(async () => {
  const BEFORE = Date.parse('2026-10-06T00:00:00Z');
  console.log('━━━ 1. 안내 문구(한·영·일) ━━━');
  await t('세 언어 모두 Play 코드 등록 → 계속(결제 창) → 무료 표시 확인 후 구독 순서', () => {
    const ko = couponGuideCopy('ko', BEFORE), en = couponGuideCopy('en', BEFORE), ja = couponGuideCopy('ja', BEFORE);
    assert.equal(ko.steps.length, 3); assert.equal(en.steps.length, 3); assert.equal(ja.steps.length, 3);
    assert.ok(ko.steps[2].includes('«구독»') && en.steps[2].includes('“Subscribe”') && ja.steps[2].includes('「定期購入」'));
    assert.ok(ko.steps[0].includes('Play 스토어') && ko.steps[0].includes('코드 사용'));
    assert.ok(en.steps[0].includes('Play Store') && en.steps[0].includes('Redeem code'));
    assert.ok(ja.steps[0].includes('Playストア') && ja.steps[0].includes('コードを利用'));
    assert.ok(ko.steps[1].includes('[구독 시작]') && ko.cta === '② 구독 시작' && en.cta === '② Start subscription' && ja.cta === '② 定期購入を開始');
    // 요점(대표 10/6): «구독»까지 해야 PRO
    assert.ok(ko.lede.includes('«구독»까지 눌러야 PRO가 켜집니다') && en.lede.includes('PRO starts only after you tap “Subscribe”') && ja.lede.includes('「定期購入」まで押すとPROが有効になります'));
  });
  await t('무료 요약은 적용 완료가 아닌 조건부 안내 · 가격·해지 고지는 보존', () => {
    const ko = couponGuideCopy('ko', BEFORE), en = couponGuideCopy('en', BEFORE), ja = couponGuideCopy('ja', BEFORE);
    for (const c of [ko, en, ja]) assert.equal(c.freeHead, c.steps[2]);
    assert.equal(ko.warning, '결제 창에 30일 무료가 보일 때만 승인하세요. 금액이 바로 청구되는 화면이면 취소하세요.');
    assert.equal(en.warning, 'Approve only when checkout shows free for 30 days. Cancel if the screen shows an immediate charge.');
    assert.equal(ja.warning, '購入画面に30日間無料と表示された場合のみ、承認してください。金額が、すぐに請求される画面なら、キャンセルしてください。');
    assert.equal(ko.after('₩11,900'), '이후 월 ₩11,900 자동 갱신');
    assert.equal(en.after('$9.99'), 'then $9.99/mo, auto-renews');
    assert.equal(ja.after('¥1,280'), '以降は月額¥1,280で自動更新');
    // 결제 수단이 필요하다(구글 «A valid form of payment is required») — 무료여도 카드 등록 화면이 나올 수 있음을 미리 알린다
    assert.equal(ko.fine, '구글 결제 수단이 필요합니다 · 30일 안에 해지하면 0원 · 해지는 Play 스토어 → 결제 및 정기 결제에서');
    assert.equal(en.fine, 'A Google payment method is required · Cancel within 30 days and pay nothing · Cancel in Play Store → Payments & subscriptions');
    assert.equal(ja.fine, 'Googleのお支払い方法が必要です・30日以内に解約すれば0円・解約はPlayストア → お支払いと定期購入から');
    for (const c of [ko, en, ja]) assert.ok(!/[₩¥$]\s?\d/.test(c.lede + c.steps.join('') + c.freeHead + c.fine + c.saved), '가격 숫자를 문구에 박지 않는다(스토어 문자열만)');
  });
  await t('KRW/JPY/USD: 언어와 무관하게 월간 priceString 그대로 · 통화별 0 표기 없음 · 다른 문구 보존', () => {
    for (const locale of ['ko', 'en', 'ja'] as const) {
      for (const price of ['₩11,900', '¥1,280', 'US$9.99', ' US$9.99 ']) {
        const copy = couponGuideCopy(locale, BEFORE, price);
        const expected = {
          ko: `결제 창에 30일 무료가 보일 때만 승인하세요. 금액(월 ${price})이 바로 청구되는 화면이면 취소하세요.`,
          en: `Approve only when checkout shows free for 30 days. Cancel if the screen shows an immediate charge (${price}/month).`,
          ja: `購入画面に30日間無料と表示された場合のみ、承認してください。月${price}が、すぐに請求される画面なら、キャンセルしてください。`,
        };
        assert.equal(copy.warning, expected[locale]);
        assert.equal(copy.warning, couponSafetyCopy(locale, price));
        assert.ok(!/[₩¥$]0\b/.test(copy.warning));
        const { warning, after, ...rest } = copy;
        const { warning: fallback, after: fallbackAfter, ...fallbackRest } = couponGuideCopy(locale, BEFORE);
        assert.deepEqual(rest, fallbackRest);
        assert.equal(after(price), fallbackAfter(price));
      }
    }
    assert.equal(couponGuideCopy('de', BEFORE, '¥1,280').warning, couponSafetyCopy('en', '¥1,280'));
  });
  await t('가격 없음/null/빈 문자열/공백: 무료 30일과 취소 조건 유지 · 금액·자리표시자·빈 괄호 없음', () => {
    for (const locale of ['ko', 'en', 'ja'] as const) {
      for (const price of [undefined, null, '', '  ']) {
        const copy = couponGuideCopy(locale, BEFORE, price);
        assert.equal(copy.warning, COUPON_SAFETY[locale]);
        assert.ok(copy.warning.includes({ ko: '30일 무료', en: 'free for 30 days', ja: '30日間無料' }[locale]));
        assert.ok(!/[₩¥$]|11,900|1,280|9\.99|\(\)|undefined|null/.test(copy.warning));
      }
    }
  });
  await t('무료 일수는 Play 프로모션 기간에만(10/31 00:00 GMT 전) — 뒤엔 일수 없이 «무료 기간»', () => {
    assert.equal(PLAY_FREE_DAYS, 30);
    assert.equal(freeDaysNow(PLAY_PROMO_END - 1), 30); assert.equal(freeDaysNow(PLAY_PROMO_END), null);
    const ko = couponGuideCopy('ko', PLAY_PROMO_END), en = couponGuideCopy('en', PLAY_PROMO_END);
    assert.ok(!/30/.test(ko.lede + ko.steps.join('') + ko.freeHead + ko.fine + ko.settingsSub));
    assert.ok(ko.steps[2].includes('«구독»') && en.steps[2].includes('“Subscribe”'), '«구독» 단계는 그대로');
  });
  await t('설정 행 아래 한 줄(안드로이드) — «결제 창에서 코드 입력 → 구독»', () => {
    assert.equal(couponGuideCopy('ko', BEFORE).settingsSub, 'Play 스토어 → 결제 및 정기 결제 → 코드 사용');
    assert.equal(couponGuideCopy('en', BEFORE).settingsSub, 'Play Store → Payments & subscriptions → Redeem code');
    assert.equal(couponGuideCopy('ja', BEFORE).settingsSub, 'Playストア → お支払いと定期購入 → コードを利用');
    assert.equal(toCgLocale('de'), 'en'); assert.equal(toCgLocale(null), 'en');
  });

  console.log('━━━ 2. 안드로이드 «쿠폰 코드 입력» = 안내 시트(Play 코드 사용 화면을 열지 않는다) ━━━');
  await t('안드 앱: openRedeem → «guide» · 시트 상태(출처·언어) · Play 주소로 이동·새 탭 0', async () => {
    capPlatform = 'android';
    const seen: number[] = [];
    const off = couponGuide.subscribe(() => seen.push(1));
    const r = await openRedeem('settings', 'ko');
    assert.equal(r, 'guide');
    const s = couponGuide.getSnapshot();
    assert.ok(s && s.src === 'settings' && s.locale === 'ko' && s.id > 0);
    assert.equal(seen.length, 1);
    assert.deepEqual(opened, [], 'window.open 없음');
    assert.equal(g.window.location.href, 'https://www.signumhq.com/ja/app-view/settings', '웹뷰를 play.google.com/redeem 으로 보내지 않는다');
    couponGuide.close(s!.id + 999); assert.ok(couponGuide.getSnapshot(), '다른 id 로는 안 닫힌다');
    couponGuide.close(s!.id); assert.equal(couponGuide.getSnapshot(), null);
    off();
    assert.equal(redeemIsAndroid(), true);
  });
  await t('언어를 안 넘기면 화면 경로의 언어(/ja/app-view/…)', async () => {
    const r = await openRedeem('wl_limit');
    assert.equal(r, 'guide');
    assert.equal(couponGuide.getSnapshot()!.locale, 'ja');
    couponGuide.close();
  });

  console.log('━━━ 3. [계속] 뒤 순서 ━━━');
  const flow = (buy: () => Promise<{ ok: boolean; isPro: boolean; cancelled?: boolean; error?: string }>, recheck = async () => false) => {
    const log: string[] = [];
    return { log, deps: {
      redeemOpened: true,
      codeAppliedConfirmed: true,
      purchase: async () => { log.push('purchase'); return buy(); },
      recheck: async () => { log.push('recheck'); return recheck(); },
      notifyPro: () => { log.push('notify'); },
      track: (st: string) => { log.push(st); },
    } };
  };
  await t('코드 적용 미확인·필드 누락이면 구매·계측·권한 알림 모두 0', async () => {
    for (const value of [false, undefined, null, 'true']) {
      const f = flow(async () => ({ ok: true, isPro: true }));
      assert.equal(await runCouponPurchase({ ...f.deps, codeAppliedConfirmed: value } as any), 'unconfirmed');
      assert.deepEqual(f.log, []);
    }
  });
  await t('등록 열기 미확인·필드 누락이면 사용자 확인만으로 구매 불가', async () => {
    for (const redeemOpened of [false, undefined, null, 'true']) {
      const f = flow(async () => ({ ok: true, isPro: true }));
      assert.equal(await runCouponPurchase({ ...f.deps, redeemOpened } as any), 'unconfirmed');
      assert.deepEqual(f.log, []);
    }
  });
  await t('구매 → PRO: code_cta → 구매 → 공용 상태 알림 → code_pro', async () => {
    const f = flow(async () => ({ ok: true, isPro: true }));
    assert.equal(await runCouponPurchase(f.deps as any), 'pro');
    assert.deepEqual(f.log, ['code_cta', 'purchase', 'notify', 'code_pro']);
  });
  await t('결제는 됐는데 권한이 아직(noent) → 다시 읽기 → PRO 면 알림·code_pro / 끝까지 아니면 pending(알림 없음)', async () => {
    const a = flow(async () => ({ ok: true, isPro: false }), async () => true);
    assert.equal(await runCouponPurchase(a.deps as any), 'pro');
    assert.deepEqual(a.log, ['code_cta', 'purchase', 'recheck', 'notify', 'code_pro']);
    const b = flow(async () => ({ ok: true, isPro: false }), async () => false);
    assert.equal(await runCouponPurchase(b.deps as any), 'pending');
    assert.deepEqual(b.log, ['code_cta', 'purchase', 'recheck']);
  });
  await t('취소 = 조용히(cancelled) · 실패 = error · 구매가 던져도 error · 어느 쪽도 PRO 알림 없음', async () => {
    const c = flow(async () => ({ ok: false, isPro: false, cancelled: true }));
    assert.equal(await runCouponPurchase(c.deps as any), 'cancelled'); assert.deepEqual(c.log, ['code_cta', 'purchase']);
    const e = flow(async () => ({ ok: false, isPro: false, error: 'iap_unavailable' }));
    assert.equal(await runCouponPurchase(e.deps as any), 'error'); assert.deepEqual(e.log, ['code_cta', 'purchase']);
    const x = flow(async () => { throw new Error('boom'); });
    assert.equal(await runCouponPurchase(x.deps as any), 'error'); assert.ok(!x.log.includes('notify'));
  });
  await t('다시 읽기 = refreshProAfterRedeem(«sheet») 순서 — 즉시·3초·8초, syncPurchases 없음', async () => {
    const log: string[] = []; let c = 0;
    const ok = await refreshProAfterRedeem('sheet', {
      check: async () => { log.push('check'); return ++c >= 3; }, sync: async () => { log.push('sync'); }, wait: async (ms) => { log.push(`wait${ms}`); },
    });
    assert.equal(ok, true); assert.deepEqual(log, ['check', 'wait3000', 'check', 'wait8000', 'check']);
  });
  await t('퍼널 단계 code_cta 는 닫힌 목록 안(code_open 과 code_pro 사이)', () => {
    const i = FUNNEL_STAGES.indexOf('code_cta' as any);
    assert.ok(i > 0 && FUNNEL_STAGES[i - 1] === 'code_open' && FUNNEL_STAGES[i + 1] === 'code_pro');
  });

  console.log('━━━ 4. 복귀 때 밖-구매 동기화(안드로이드) ━━━');
  const T0 = Date.parse('2026-10-06T01:00:00Z');
  await t('간격 판정: 처음은 돈다 · 10분 안은 안 돈다 · 10분 지나면 돈다 · 도는 중·결제 창 중엔 안 돈다', () => {
    assert.equal(FOREGROUND_SYNC_MIN_GAP_MS, 600_000);
    assert.equal(shouldForegroundSync({ now: T0, lastAt: null, inflight: false, storeFlow: false }), true);
    assert.equal(shouldForegroundSync({ now: T0 + 599_999, lastAt: T0, inflight: false, storeFlow: false }), false);
    assert.equal(shouldForegroundSync({ now: T0 + 600_000, lastAt: T0, inflight: false, storeFlow: false }), true);
    assert.equal(shouldForegroundSync({ now: T0, lastAt: null, inflight: true, storeFlow: false }), false);
    assert.equal(shouldForegroundSync({ now: T0, lastAt: null, inflight: false, storeFlow: true }), false);
  });
  const fdeps = (o: { pro: boolean[]; storeFlow?: boolean; syncThrows?: boolean; now: () => number }) => {
    const log: string[] = []; let i = 0;
    return { log, deps: {
      isPro: async () => { const v = o.pro[Math.min(i, o.pro.length - 1)]; i++; log.push(`isPro:${v}`); return v; },
      sync: async () => { log.push('sync'); if (o.syncThrows) throw new Error('net'); },
      notifyPro: () => { log.push('notify'); },
      storeFlow: () => !!o.storeFlow,
      now: o.now,
    } };
  };
  await t('PRO 가 아니면 syncPurchases 한 번 → 다시 읽어 PRO 면 공용 상태에 알림 · 10분 안의 복귀는 건너뜀 · 10분 뒤 다시', async () => {
    let now = T0; const st = { lastAt: null as number | null, inflight: false };
    const a = fdeps({ pro: [false, true], now: () => now });
    assert.equal(await foregroundProSync(a.deps, st), 'synced_pro');
    assert.deepEqual(a.log, ['isPro:false', 'sync', 'isPro:true', 'notify']); assert.equal(st.lastAt, T0);
    now = T0 + 5 * 60_000;
    const b = fdeps({ pro: [false], now: () => now });
    assert.equal(await foregroundProSync(b.deps, st), 'skip'); assert.deepEqual(b.log, [], '10분 안 — getCustomerInfo 도 안 부른다');
    now = T0 + 10 * 60_000;
    const c = fdeps({ pro: [false, false], now: () => now });
    assert.equal(await foregroundProSync(c.deps, st), 'synced'); assert.deepEqual(c.log, ['isPro:false', 'sync', 'isPro:false']);
  });
  await t('이미 PRO 면 syncPurchases 를 부르지 않는다(간격 시계도 그대로)', async () => {
    const st = { lastAt: null as number | null, inflight: false };
    const a = fdeps({ pro: [true], now: () => T0 });
    assert.equal(await foregroundProSync(a.deps, st), 'already_pro'); assert.deepEqual(a.log, ['isPro:true']); assert.equal(st.lastAt, null);
  });
  await t('구글 결제 창이 떠 있는 중(앱 안 구매·복원 진행)엔 건너뜀 — 끝난 뒤 복귀에 돈다', async () => {
    const st = { lastAt: null as number | null, inflight: false };
    const a = fdeps({ pro: [false], storeFlow: true, now: () => T0 });
    assert.equal(await foregroundProSync(a.deps, st), 'skip'); assert.deepEqual(a.log, []); assert.equal(st.lastAt, null);
  });
  await t('동시에 두 번 울려도 한 번만(도는 중) · 동기화가 실패해도 시도로 센다(10분 안 재시도 없음)', async () => {
    const st = { lastAt: null as number | null, inflight: false };
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const log: string[] = [];
    const deps = {
      isPro: async () => { log.push('isPro'); await gate; return false; },
      sync: async () => { log.push('sync'); }, notifyPro: () => {}, storeFlow: () => false, now: () => T0,
    };
    const p1 = foregroundProSync(deps, st);
    const r2 = await foregroundProSync(deps, st);
    assert.equal(r2, 'skip');
    release(); assert.equal(await p1, 'synced'); assert.equal(log.filter((x) => x === 'sync').length, 1);
    const st2 = { lastAt: null as number | null, inflight: false };
    const e = fdeps({ pro: [false], syncThrows: true, now: () => T0 });
    assert.equal(await foregroundProSync(e.deps, st2), 'error'); assert.equal(st2.inflight, false); assert.equal(st2.lastAt, T0);
    const e2 = fdeps({ pro: [false], now: () => T0 + 60_000 });
    assert.equal(await foregroundProSync(e2.deps, st2), 'skip');
  });

  console.log('━━━ 5. 쿠폰 화면 안드로이드판 — «② 구독» 단계 ━━━');
  const REDEEM = 'https://apps.apple.com/redeem?ctx=offercodes&id=6783130444&code=THREADSPRO';
  const PLAYI = 'https://play.google.com/store/apps/details?id=com.signumhq.app&referrer=utm_source%3Dthreads';
  await t('웹 ko/en/ja: 등록 → 무료 미표시 경고 → 구독 순서(일반·인앱·선물)', () => {
    for (const lang of ['ko', 'en', 'ja'] as const) {
      for (const variant of [{}, { androidInApp: true }, { gift: 'offline-test' }]) {
        const h = couponHtml({ platform: 'android', lang, fromTag: null, code: 'ZZTEST', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI, ...variant });
        const x = textOf(h);
        assert.ok(x.includes(COUPON_SAFETY[lang]));
        const warning = textOf(h.match(/<p class="step2" id="coupon-warning">(.*?)<\/p>/)![1]);
        assert.equal(warning, couponGuideCopy(lang, BEFORE).warning, '스토어 가격이 없는 서버 웹 경고는 금액 생략');
        assert.ok(!/[₩¥$]|11,900|1,280|9\.99/.test(warning));
        if (lang === 'ja') {
          const chunks = [...h.match(/id="coupon-warning">(.*?)<\/p>/)![1].matchAll(/<span class="nw">(.*?)<\/span>/g)].map((m) => textOf(m[1]));
          assert.deepEqual(chunks, ['購入画面に30日間無料と表示された場合のみ、', '承認してください。金額が、', 'すぐに請求される画面なら、', 'キャンセルしてください。'], '기존 구두점 줄바꿈 유지');
        }
        assert.ok(h.indexOf('id="coupon-warning"') < h.indexOf('id="step2"'));
        if (!('gift' in variant)) assert.ok(h.indexOf('id="play"') < h.indexOf('id="coupon-warning"'));
      }
      const ios = couponHtml({ platform: 'ios', lang, fromTag: null, code: 'ZZTEST', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI });
      assert.ok(!ios.includes(COUPON_SAFETY[lang]), 'iOS 경로에 안드 경고를 추가하지 않는다');
    }
  });
  await t('ko: ① Play 스토어에서 코드 등록 → ② «구독»(30일 안에 해지하면 0원) → 구독 화면이 안 나오면 앱 안 경로 → 손입력(그다음 ②) 순서', () => {
    const h = couponHtml({ platform: 'android', lang: 'ko', fromTag: 'threads', code: 'THREADSPRO', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI });
    const x = textOf(h);
    const i1 = x.indexOf('① Play 스토어에서 코드 등록');
    const i2 = x.indexOf('② 이어서 «구독»을 눌러야 PRO가 시작됩니다 — 30일 안에 해지하면 0원');
    const i3 = x.indexOf('구독 화면이 안 나오면: SIGNUM HQ 앱 → 설정 → 🎟\u00a0쿠폰 코드 입력 → ② 구독 시작 → «구독»');
    const i4 = x.indexOf('Play 스토어 → 결제 및 정기 결제 → 코드 사용에 직접 입력해도 됩니다(그다음 ②)');
    assert.ok(i1 > 0 && i2 > i1 && i3 > i2 && i4 > i3, `${i1} ${i2} ${i3} ${i4}`);
    assert.ok(h.includes('<p class="step2" id="step2">'));
    assert.ok(x.includes('30일 무료 뒤 월 ₩11,900 자동 갱신 · 언제든 해지'), '«무료» 문장 안 자동 갱신 가격은 그대로');
    assert.ok(x.includes('구글 결제 수단 필요 · 해지는 Play 스토어 → 결제 및 정기 결제에서'));
    assert.ok(!/[A-Z0-9]{23}/.test(h), '번호는 서버 HTML 에 실리지 않는다');
  });
  await t('en·ja 도 같은 단계(“Subscribe” · 「定期購入」) · 앱 안 경로의 이름이 앱 설정 문구와 같다', () => {
    const en = textOf(couponHtml({ platform: 'android', lang: 'en', fromTag: 'x_us', code: 'XPRO', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI }));
    assert.ok(en.includes('① Redeem code in Play Store') && en.includes('② Then tap “Subscribe” to start PRO — cancel within 30 days and pay nothing'));
    assert.ok(en.includes('No subscribe screen? SIGNUM HQ app → Settings → 🎟\u00a0Redeem a code → ② Start subscription → “Subscribe”'));
    const ja = textOf(couponHtml({ platform: 'android', lang: 'ja', fromTag: 'note', code: 'NOTEJP', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI }));
    assert.ok(ja.includes('① Playストアでコードを登録') && ja.includes('② 続けて「定期購入」を押すとPROが始まります — 30日以内に解約すれば0円'));
    assert.ok(ja.includes('購入画面が出ない場合: SIGNUM HQアプリ → 設定 → 🎟\u00a0クーポンコードを使う → ② 定期購入を開始 →「定期購入」'));
    // 앱 문구와 같은 이름(설정 행 이름 · 시트 [계속])
    assert.ok(en.includes(couponGuideCopy('en').cta) && ja.includes(couponGuideCopy('ja').cta));
  });
  await t('아이폰 화면은 그대로(② 단계 없음 — 애플 창의 «사용» = 구독 시작)', () => {
    const h = couponHtml({ platform: 'ios', lang: 'ko', fromTag: 'threads', code: 'THREADSPRO', appleRedeemUrl: REDEEM, playInstallUrl: PLAYI });
    assert.ok(!h.includes('id="step2"') && h.includes('쿠폰 적용하고 무료로 시작') && h.includes('1개월 무료 뒤 월 ₩11,900 자동 갱신 · 언제든 해지'));
  });

  console.log('━━━ 6. 배선(소스) ━━━');
  await t('redeem.ts: 안드로이드는 안내 시트만 연다 — Play 코드 사용 화면으로 웹뷰를 보내는 코드 0 · restorePurchases 0', () => {
    const r = src('src/lib/app/redeem.ts');
    assert.ok(r.includes("couponGuide.open({ src, locale, onPurchased })") && r.includes("return 'guide'"));
    assert.ok(!r.includes('openViaSystem') && !/location\.href\s*=/.test(r), 'Play 로 보내는 이동 없음');
    assert.ok(!/restorePurchases\s*\(/.test(r.replace(/\/\/.*$/gm, '')));
  });
  await t('시트: 기존 구매 경로(useProStatus().purchase(«monthly»)) · noent 다시 읽기(«sheet») · 공용 상태 알림 · 복원 호출 0', () => {
    const s = src('src/components/app/CouponGuideSheet.tsx');
    assert.ok(s.includes("purchase('monthly', codePurchaseSrc(req.src))") && s.includes("recheck: onProInfo => refreshProAfterRedeem('sheet', undefined, false, onProInfo)") && s.includes('notifyProPurchased(true)'));
    assert.ok(s.includes('useBackToClose(true, dismiss)') && s.includes('useLayer(true, dismiss, sheetRef)') && s.includes('const dismiss = useCallback(() => { onClose(); announceGuideDismissed(); }, [onClose])'));
    // 배너: 설정 화면(자체 setBannerSuppressed — 훅 개수 밖)에선 훅을 걸지 않는다 — 닫힐 때 설정 위로 배너가 되살아나지 않게
    assert.ok(s.includes('useBannerSuppression(!onSettings)') && /\\\/app-view\\\/settings/.test(s));
    assert.ok(!/restore(Purchases)?\s*\(/.test(s.replace(/\/\/.*$/gm, '')));
    assert.ok(src('src/components/app/CouponGuideHost.tsx').includes("import('./CouponGuideSheet')"), '열릴 때만 불러온다');
    assert.ok(src('src/app/[locale]/app-view/layout.tsx').includes('<CouponGuideHost />'), '앱 레이아웃에 하나');
  });
  await t('복귀 동기화: 안드로이드에서만 시작(NativeAppProvider) · app:resume · syncPurchases(복원 아님) · 결제 창 표시 플래그(purchasePro·restorePro)', () => {
    const nap = src('src/components/native/NativeAppProvider.tsx');
    assert.ok(/if \(_platform === 'android'\) \{\s*import\('@\/lib\/app\/foregroundProSync'\)\.then\(\(m\) => m\.startForegroundProSync\(\)\)/.test(nap));
    const f = src('src/lib/app/foregroundProSync.ts');
    assert.ok(f.includes("addEventListener('app:resume'") && f.includes('Purchases.syncPurchases()') && f.includes("getPlatform() === 'android'"));
    assert.ok(!/restorePurchases\s*\(/.test(f.replace(/\/\/.*$/gm, '').replace(/«[^»]*»/g, '')));
    const rc = src('src/services/revenueCat.ts');
    for (const name of ['purchasePro', 'restorePro', 'purchaseExpiredOffer', 'withStoreFlow']) {
      const start = rc.indexOf('export async function ' + name);
      assert.notEqual(start, -1, name);
      const body = rc.slice(start, rc.indexOf('\n}', start));
      assert.match(body, /changeStoreFlows\(1\);/, name);
      assert.match(body, /finally\s*\{\s*changeStoreFlows\(-1\);/, name);
    }
  });
  await t('설정 페이월 안의 클릭이 설정 바깥막(handleClose)까지 올라가지 않는다 — 쿠폰 안내가 화면 이동으로 닫히던 결함(9/2~)', () => {
    const st = src('src/app/[locale]/app-view/settings/page.tsx');
    assert.ok(/<div onClick=\{\(e\) => e\.stopPropagation\(\)\}>\s*<ProPaywall locale=\{locale\} src="settings"/.test(st));
  });
  await t('입구 셋 모두 언어를 넘긴다(설정·작은 링크·«내 종목» 시트)', () => {
    assert.ok(src('src/app/[locale]/app-view/settings/page.tsx').includes("openRedeem('settings', locale)"));
    assert.ok(src('src/components/app/RedeemCodeLink.tsx').includes('openRedeem(src, locale, onPurchased)'));
    assert.ok(src('src/components/app/watchlist/ProUpsellSheet.tsx').includes("openRedeem(mode === 'limit' ? 'wl_limit' : 'wl_upsell', loc)"));
  });

  console.log(`\n✅ couponSubscribe: ${n}건 통과`);
})().catch((e) => { console.error(e); process.exit(1); });
