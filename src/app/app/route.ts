import { NextRequest, NextResponse, after } from 'next/server';
import { getFromCache, setInCache } from '@/services/redisClient';
import { normalizeFrom, playUrlWithReferrer, appleStoreUrl } from '@/lib/marketing/storeRedirect';
import { previewLang, visitorLang, previewHtml, previewResponseInit, isLivePromoCode, isEndedPromoCode } from '@/lib/marketing/linkPreview';
import { UA_BOT_RE, isPreviewBot, clickFields, recordClick } from '@/lib/marketing/clickHuman';
import { desktopHandoffHtml, desktopRedeemHtml } from '@/lib/marketing/desktopHandoff';
import { recordRef, refBucketFor, refDevice } from '@/lib/marketing/clickRef';
import { couponHtml } from '@/lib/marketing/couponHtml';
import { COUPON_CLAIMED_COOKIE, clientIp, playCouponScreenEligible } from '@/lib/marketing/couponClaim';
import { androidCouponLive, iosStayHintFlag } from '@/lib/marketing/coupon';
import { isAndroidInAppBrowser, inAppFamily, inAppViewFields, androidInAppHtml } from '@/lib/marketing/androidInApp';
import { isIosInAppBrowser } from '@/lib/marketing/iosInApp';
import { GIFT_FROM, normalizeGiftRef } from '@/lib/gift/gift';
import { recordGiftRef } from '@/lib/gift/giftClick';
import { isInviteFrom } from '@/lib/invite/kinds';
import { touchFromRequest } from '@/lib/invite/touch';
import { giftEnabled, installUrl } from '@/lib/giftShare/config';
import { campaignLanding, giftLanding } from '@/lib/giftShare/landing';
import { giftCampaign } from '@/lib/giftShare/campaign';
import { giftHeaders, giftOs } from '@/lib/giftShare/http';

// /app — device-aware store smart link (single URL for bios, QR codes, and post CTAs).
// Measurement: ?from=<channel> is counted into `mkt:attr:hit:<from>:<etDate>` (the exact
// key the marketing-console metrics tab reads) via after(), so the store redirect stays
// instant and Redis latency/outages can never delay or break it.
// Middleware matcher excludes `app$` so this route is never locale-rewritten by next-intl.

const APP_STORE_URL =
  'https://apps.apple.com/app/signum-hq-stock-market-intel/id6783130444';
// Play listing live since 2026-07-13 (com.signumhq.app returns 200).
const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.signumhq.app';
// 리딤 주소(apps.apple.com/redeem)가 요구하는 «숫자 id». 위 APP_STORE_URL 의 id 와 같은 값이다.
const APPLE_APP_ID = '6783130444';
/** 애플 오퍼 코드 적용 주소 — 앱이 없으면 애플이 설치부터 안내한다.
 *  캠페인 토큰(pt·ct)은 붙이지 않는다: 적용 주소에 붙여도 되는지 애플 문서·포럼(thread/761598, 2024-08 질문·답 0건)에 근거가 없다(2026-10-04 G0 확인). */
const appleRedeemUrl = (code: string) =>
  `https://apps.apple.com/redeem?ctx=offercodes&id=${APPLE_APP_ID}&code=${encodeURIComponent(code)}`;

// ET market-day key component — MUST stay identical to mkt.ts etDate() / K.attrHit()
// so the metrics tab reads the same keys we write here. Replicated (not imported) to keep
// this public redirect route free of the admin-auth module mkt.ts pulls in.
function etDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// Attribution is best-effort: the `from` tag is bounded (no arbitrary key-space growth),
// the write is TTL'd, and any failure is swallowed so measurement never affects the redirect.
/**
 * ★2026-09-22 — 클릭을 «기기»로도 센다.
 * 왜: 21일 클릭 882 건인데 Play 등록정보 열람은 11 건이었다. 등록정보를 연 사람의 61% 가 설치하므로
 * 클릭이 스토어까지 갔다면 설치는 수백이어야 한다. 즉 «클릭이 스토어에 닿지 못한다».
 * 가장 유력한 구멍은 데스크톱이다 — Medium·LinkedIn·IndieHackers·Quora 는 데스크톱 독자가 많은데
 * 데스크톱에서 apps.apple.com 을 열면 «설치할 방법이 없다». 그런데 지금 집계는 기기를 구분하지 않아
 * 그 구멍의 «크기»를 잴 수가 없었다. 태그당 하루 한 칸을 더 쓰는 것으로 그걸 잰다.
 * 리다이렉트에는 영향이 없다(응답 후 after() 안에서 돌고, 실패는 삼킨다).
 */
type HitPlatform = 'android' | 'ios' | 'desktop';

// 같은 사람 클릭의 국가만 보조 필드로 둔다. 원래 분류·초대 판정에는 영향을 주지 않는다.
function recordSmartClick(request: NextRequest, from: string | null, fields: string[]) {
  const country = request.headers.get('x-vercel-ip-country');
  const device = fields[0]?.split('|')[0];
  if ((device === 'ios' || device === 'desktop') && fields[0] === device + '|human' && country && /^[A-Z]{2}$/.test(country)) {
    fields = [...fields, device + '|country:' + country];
  }
  return recordClick('sg', from, fields);
}

async function bump(key: string): Promise<void> {
  const current = (await getFromCache<number>(key)) || 0;
  await setInCache(key, current + 1, 60 * 60 * 24 * 45); // 45-day TTL auto-cleans old daily keys
}

async function recordHit(fromRaw: string | null, platform?: HitPlatform): Promise<void> {
  const from = (fromRaw || '').toLowerCase();
  if (!/^[a-z0-9_]{1,24}$/.test(from)) return; // ignore missing / malformed tags
  try {
    const day = etDate();
    // 기존 키는 «그대로» 둔다 — 21일치 추세가 여기에 쌓여 있다(형식을 바꾸면 과거가 끊긴다).
    await bump(`mkt:attr:hit:${from}:${day}`);
    if (platform) await bump(`mkt:attr:hit:${from}:${platform}:${day}`);
  } catch {
    /* swallow — a metrics write must never break the store redirect */
  }
}

/**
 * ★2026-09-26 — «데스크톱 클릭»이 사람인지 잰다(동작은 그대로, 카운터만 더한다).
 * 왜: 9/23~25 블루스키 계열 태그(bluesky·bluesky_bip·bluesky_pin) 91클릭이 «폰 0»이었다. 블루스키는 모바일 앱
 * 사용자가 많아서, 사람이 누른 것이라면 나오기 어려운 비율이다. 게시물은 대부분 좋아요 0·팔로워 25였다.
 * PREVIEW_BOT_RE 에 없는 수집기(meta-externalagent·Go-http-client·python-requests·헤드리스 브라우저 등)는
 * 지금 전부 «desktop 클릭»으로 잡힌다 — 그 숫자가 «키우기» 레인(어디에 더 쓸지)을 정하고 있다.
 * 그래서 데스크톱으로 분류된 요청을 UA 계열로 한 칸 더 센다: mkt:attr:ua:<from>:<kind>:<ET날짜>
 *   nomoz = UA 에 Mozilla/ 가 없다(라이브러리·스크립트) · bot = 수집기 표지 · nolang = Accept-Language 없음
 *   mac · win · linux · other = 사람 브라우저로 보이는 것
 */
// UA_BOT_RE 는 lib/marketing/clickHuman.ts 한 곳에 있다(사람 판정과 같은 것을 쓴다 — 2026-10-04).

function uaKind(ua: string, acceptLanguage: string | null): string {
  if (!/Mozilla\//.test(ua)) return 'nomoz';
  if (UA_BOT_RE.test(ua)) return 'bot';
  if (!acceptLanguage) return 'nolang';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'win';
  if (/Linux|X11|CrOS/.test(ua)) return 'linux';
  return 'other';
}

async function recordUa(fromRaw: string | null, kind: string) {
    const from = (fromRaw || '').toLowerCase();
    if (!/^[a-z0-9_]{1,24}$/.test(from)) return;
    try { await bump(`mkt:attr:ua:${from}:${kind}:${etDate()}`); } catch { /* 집계 실패가 이동을 막지 않는다 */ }
}

/** PC 넘겨주기로 «폰에서» 들어온 클릭 — QR(qr)·«폰으로 보내기»(send, 2026-09-30)를 따로 잰다. 넘겨주기가 먹히는지 보려고. */
async function recordQrHit(fromRaw: string | null, kind: 'qr' | 'send' = 'qr') {
    const from = (fromRaw || '').toLowerCase();
    if (!/^[a-z0-9_]{1,24}$/.test(from)) return;
    try { await bump(`mkt:attr:${kind}:${from}:${etDate()}`); } catch { /* 집계 실패가 이동을 막지 않는다 */ }
}

/** 코드 링크 클릭 — 일반 클릭과 «따로» 센다. 섞으면 코드가 먹혔는지 영영 못 잰다. */
async function recordCodeHit(fromRaw: string | null) {
    const from = (fromRaw || '').toLowerCase();
    if (!/^[a-z0-9_]{1,24}$/.test(from)) return;
    try { await bump(`mkt:attr:code:${from}:${etDate()}`); } catch { /* 집계 실패가 이동을 막지 않는다 */ }
}

/** 선물 토큰·기존 링크 모두 같은 추천 판정으로 응답 뒤에만 터치를 기록한다. */
function scheduleInviteTouch(request: NextRequest, fromTag: string | null, humanField: string | undefined, osOverride?: 'ios' | 'android' | 'desktop'): void {
  const inviteRef = isInviteFrom(fromTag) ? normalizeGiftRef(request.nextUrl.searchParams.get('ref')) : null;
  if (inviteRef) {
    const ua = request.headers.get('user-agent') || '';
    const touchHuman = humanField?.endsWith('|human') === true;
    const touchOs = osOverride ?? (/android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'desktop');
    // 2026-11-13 inv = 서명된 초대 토큰(있으면 — 서명·만료·ref 대조는 기록하는 쪽 lib/invite/engine.recordTouch)
    const inv = request.nextUrl.searchParams.get('inv');
    after(() => touchFromRequest(request.headers, { from: fromTag, ref: inviteRef, os: touchOs, human: touchHuman, inv }));
  }
}

// 링크 미리보기 기계는 `@/lib/marketing/linkPreview` 한 곳에 있다.
// ★2026-09-20: 예전엔 이 파일 안에만 있었고 /app-uc·/app-wim 에는 아예 없었다
//   (UC·WIM 링크가 카드 없이 맨 URL 로 떴다). 공용 모듈로 빼서 세 라우트가 같은 것을 쓴다.
export async function GET(request: NextRequest) {
  if (giftEnabled() && request.nextUrl.searchParams.has('gift')) {
    // 조기 반환으로 기존 추천 터치를 건너뛰지 않게 한다. GET은 선물 재고를 배정하지 않는다.
    const ua = request.headers.get('user-agent') || '';
    if (!isPreviewBot(ua)) {
      const fromTag = normalizeFrom(request.nextUrl.searchParams.get('from'));
      const fields = clickFields(request.headers, request.method, refBucketFor(request));
      const humanField = fields[0];
      after(() => recordSmartClick(request, fromTag, fields));
      after(() => recordHit(fromTag, giftOs(request) ?? 'desktop'));
      // 맥 UA iPad 는 QR 화면의 터치 감지가 붙인 gift_os=ios 로만 iOS 로 판정된다(giftOs) — 추천 터치도 같은 판정을 쓴다.
      scheduleInviteTouch(request, fromTag, humanField, giftOs(request) ?? 'desktop');
    }
    try { return await giftLanding(request); }
    catch { return NextResponse.redirect(installUrl(giftOs(request), { from: request.nextUrl.searchParams.get('from') }), { status: 302, headers: giftHeaders }); }
  }
  // ★2026-11-01 공개 캠페인 링크(?camp=<닫힌 목록 id>) — 링크 하나로 방문 기기마다 개인 일회용 코드 1장(lib/giftShare/campaign.ts).
  //   목록에 없는 id·선물 토큰이 함께 온 요청·플래그 꺼짐은 아래 기존 /app 그대로. GET 은 재고를 배정하지 않는다.
  const campaign = giftEnabled() ? giftCampaign(request.nextUrl.searchParams.get('camp')) : null;
  if (campaign) {
    const ua = request.headers.get('user-agent') || '';
    if (!isPreviewBot(ua)) {
      // 채널별 클릭은 기존 집계(clk:sg 사람 판정·mkt:attr:hit)에 그대로 센다 — 캠페인 링크도 같은 채널 표에 잡히게.
      const fromTag = normalizeFrom(request.nextUrl.searchParams.get('from'));
      const fields = clickFields(request.headers, request.method, refBucketFor(request));
      after(() => recordSmartClick(request, fromTag, fields));
      const platform: HitPlatform = giftOs(request) ?? 'desktop';
      after(() => recordHit(fromTag, platform));
    }
    try { return await campaignLanding(request, campaign); }
    catch { return NextResponse.redirect(installUrl(giftOs(request), { from: request.nextUrl.searchParams.get('from'), campaign: campaign.id }), { status: 302, headers: giftHeaders }); }
  }
  const ua = request.headers.get('user-agent') || '';

  // 카카오톡 «인앱 브라우저»(사람)는 미리보기 봇에서 뺀다 — clickHuman.isPreviewBot (2026-10-04)
  if (isPreviewBot(ua)) {
    const fromTag = normalizeFrom(request.nextUrl.searchParams.get('from'));
    const lang = previewLang(fromTag, request.nextUrl.searchParams.get('l'));
    // ★2026-10-05 우리 맞춤 코드 링크면 카드도 «PRO 1개월 무료»(lib/marketing/linkPreview PROMO_COPY) — 만료 뒤·남의 코드는 예전 카드
    const promo = isLivePromoCode(request.nextUrl.searchParams.get('code'));
    // ★2026-09-20 §50 수리 — 이 응답을 «캐시 가능»하게 내보내면 안 된다.
    //   Vercel CDN 은 URL 단위로 캐시하고 Vary 에 User-Agent 가 없다 → 미리보기 봇이 한 번 긁으면
    //   그 뒤 10분 동안 «사람»도 302 대신 이 HTML 을 받았다. 그리고 이 HTML 의 유일한 탈출구인
    //   meta refresh 가 «항상 애플»이었으므로 **안드로이드 사용자가 apps.apple.com 으로 보내져
    //   설치를 못 했다**(실측·재현: x-vercel-cache HIT, age 97s, 안드로이드 UA).
    //   그 클릭은 recordHit 도 안 타므로 집계에서도 사라졌다.
    return new NextResponse(
      previewHtml('signum', lang, request.nextUrl.href, /android/i.test(ua) ? PLAY_STORE_URL : APP_STORE_URL, promo,
        // ★2026-10-14 친구 초대·선물 링크(gift·share_*)의 카드는 «아이폰 전용·선착순 500명» 채널 카드 대신 전용 카드(누가 보낸 선물 + 안드로이드 쿠폰이 켜져 있으면 아이폰·안드로이드 모두)
        isInviteFrom(fromTag) ? { android: androidCouponLive() } : false),
      previewResponseInit(),
    );
  }

  // Count the hit AFTER the response is sent (zero added latency to the redirect).
  const fromTag = normalizeFrom(request.nextUrl.searchParams.get('from'));
  const campaignId = request.nextUrl.searchParams.get('camp');
  // 어디서 왔나(?ref= 또는 Referer 호스트 분류) — 응답 뒤, 실패해도 무해. lib/marketing/clickRef.ts
  //   (기기 판정은 아래 hitPlatform 과 같은 규칙 — 줄 위치는 feat/click-ua-audit 와 겹치지 않게 여기에 둔다)
  const refBucket = refBucketFor(request);
  after(() => recordRef('sg', fromTag, refDevice(ua), refBucket));
  // ★2026-10-04 사람 판정 집계(clk:sg:<from>:<날짜>) — 원시 카운터(mkt:attr:hit)는 아래에서 예전 그대로 센다. lib/marketing/clickHuman.ts
  const clickFieldsNow = clickFields(request.headers, request.method, refBucket);
  after(() => recordSmartClick(request, fromTag, clickFieldsNow));
  // ★2026-10-06 «친구에게 PRO 1개월 선물» 링크(from=gift) — «초대자별» 사람 클릭 한 칸(clk:gift:<ref 첫 글자>:<ET날짜> 의 «<ref>|<기기>|human», lib/gift/giftClick.ts).
  //   태그 단위 합계(clk:sg·code·coupon:gift, mkt:attr:hit:gift)는 이 줄 없이도 위·아래 기존 집계가 그대로 센다. ref 는 형식 검사를 통과한 익명 id 만(lib/gift/gift.ts).
  //   사람 클릭만 센다 — 수집기·미리보기가 초대자 칸을 늘리지 않게. 쿠폰 화면 단추·«내 쿠폰 받기»는 같은 ref 를 비콘에 실어 같은 칸에 더한다.
  const giftRef = fromTag === GIFT_FROM ? normalizeGiftRef(request.nextUrl.searchParams.get('ref')) : null;
  const giftHumanField = clickFieldsNow[0];
  if (giftRef && giftHumanField?.endsWith('|human')) after(() => recordGiftRef(giftRef, [giftHumanField]));
  // ★2026-10-14 추천 보상 «터치» — 초대 링크(gift·share_*)를 폰에서 «사람»이 열면 «이 IP·기기 종류에서 누구 링크가 열렸나»를 72시간 적는다.
  //   앱을 새로 설치해 처음 실행한 기기가 /api/invite/arrive 를 부르면 같은 IP·기기 종류의 터치와 맞춰 «친구가 설치했다»를 센다(lib/invite/engine.ts).
  //   초대 태그가 아니거나 ref 가 없으면 이 줄은 아무것도 하지 않는다 — 기존 링크는 글자 하나 안 바뀐다.
  scheduleInviteTouch(request, fromTag, giftHumanField);

  // Play Install Referrer — 이게 있어야 Play Console 획득 보고서가 «어느 채널이
  // 설치를 만들었는지»를 보여준다. 없으면 클릭만 알고 설치는 영영 모른다.
  // ⚠️ 정규화된 값을 넘긴다. 원본을 넘기면 하이픈 태그가 recordHit 의
  //    같은 정규식에 다시 걸려 클릭 카운터만 «조용히» 비게 된다.
  const hitPlatform: HitPlatform = /android/i.test(ua) ? 'android'
    : /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'desktop';
  after(() => recordHit(fromTag, hitPlatform));
  if (hitPlatform === 'desktop') {
    const kind = uaKind(ua, request.headers.get('accept-language'));
    after(() => recordUa(fromTag, kind));
  }

  // ★2026-10-05 안드로이드 «앱 안 브라우저»(스레드·인스타·페북·카톡·네이버·라인 등 WebView) — lib/marketing/androidInApp.ts
  //   WebView 는 Play 302 를 Play «웹 페이지»로 열어 구글 로그인에서 사람이 떠난다(10/4~5 안드 사람 클릭 11 → 안드 신규 0).
  //   그래서 이 경우만 302 대신 «Play 스토어에서 열기»(intent → Play 스토어 앱) 화면을 준다. 크롬·삼성 인터넷·아이폰·PC·봇·우리 앱은 예전 그대로.
  //   집계: 위 원시·사람 판정은 그대로, 화면 노출만 clk:inapp:<from>:<날짜> 에 더한다(단추는 /api/inapp/event 비콘).
  const xrw = request.headers.get('x-requested-with');
  const androidInApp = hitPlatform === 'android' && !UA_BOT_RE.test(ua) && isAndroidInAppBrowser({
    userAgent: ua, requestedWith: xrw, nativeCookie: request.cookies.get('sig_native')?.value ?? null,
  });
  const pageLang = () => visitorLang(fromTag, request.nextUrl.searchParams.get('l'), request.headers.get('accept-language'));
  /** 앱 안 안드로이드 화면 — 못 만들면 null(부른 쪽이 예전 302). ⚠ no-store + Vary: User-Agent(previewResponseInit) */
  const inAppPage = (playUrl: string, kind: 'link' | 'code'): NextResponse | null => {
    try {
      const html = androidInAppHtml({ lang: pageLang(), fromTag, playUrl });
      const fields = inAppViewFields(clickFieldsNow[0], inAppFamily(ua, xrw), kind);
      after(() => recordClick('inapp', fromTag, fields));
      return new NextResponse(html, previewResponseInit());
    } catch {
      return null;
    }
  };

  // ── 리딤코드 한 줄 링크 ──────────────────────────────────────────────
  //
  // ★2026-09-23 실측으로 설계했다. 리딤코드의 문제는 «코드를 어떻게 쓰게 하느냐»다:
  //   · 앱 안에는 코드 사용 입구가 «없다». RevenueCat SDK 에 presentCodeRedemptionSheet()
  //     가 들어는 있지만(node_modules 확인) 어떤 화면에도 연결돼 있지 않다 → 붙이려면 빌드·심사.
  //   · 그래서 코드만 뿌리면 사용자는 스토어 앱을 직접 열어 «기프트카드 또는 코드 사용»을
  //     찾아 들어가야 한다. 그 몇 단계에서 대부분이 떨어진다.
  //
  //   빌드 없이 한 번에 여는 길이 있다 — 스토어의 «리딤 주소»다. 둘 다 실측했다:
  //     애플  apps.apple.com/redeem?ctx=offercodes&id=6783130444&code=X
  //           → 302, code·id 가 그대로 살아남는다(데스크톱 웹에서도 열린다)
  //     Play  play.google.com/redeem?code=X → 302 (store/redeem 은 400 이다)
  //
  //   그래서 «한 줄 링크»를 여기서 만든다: signumhq.com/app?from=<채널>&code=<코드>.
  //   기기 분기와 채널 집계는 이미 있는 것을 그대로 타고, 코드가 있을 때만 목적지가 바뀐다.
  //   코드가 없으면 동작이 «완전히 이전과 같다» — 기존 링크는 아무 영향이 없다(★11/5 예외: 아래 안드로이드 쿠폰 화면).
  const rawCode = (request.nextUrl.searchParams.get('code') || '').trim().toUpperCase();
  // 형식이 아니거나 애플에서 이미 끝난 우리 코드면 «없는 것»으로 본다 — 옛 글의 링크가 «사용할 수 없음» 화면 대신 스토어 앱 화면으로 간다(2026-12-23, 아이폰·PC만 — 안드로이드는 원래 Play 설치로 간다)
  const code = /^[A-Z0-9]{4,24}$/.test(rawCode) && !(hitPlatform !== 'android' && isEndedPromoCode(rawCode)) ? rawCode : '';

  // ★2026-11-05 안드로이드 쿠폰 화면을 «링크의 애플 코드 생존»과 분리(대표 «설치를 극적으로 — 리딤코드를 뿌려서라도»).
  //   예전: 살아 있는 애플 맞춤 코드 링크에서만 → 10/31 끝난 THREADSPRO 등 옛 채널 링크·코드 없는 링크의 안드로이드는 그냥 Play 302.
  //   지금: 안드로이드 쿠폰이 켜져 있으면(androidCouponLive) 그 링크들에서도 쿠폰 화면 — 단 풀에 남은 번호가 있거나,
  //         이 브라우저가 이미 받았거나(배정 API 의 sg_cpn 쿠키) 이 IP 가 24시간 안에 받았을 때만(이미 받은 사람의 재열람).
  //   그 밖(소진·조회 실패·설정 없음·봇)은 아래 예전 동작 그대로(Play 302 · 앱 안 브라우저 안내 화면). 배정·하루 상한·IP 상한은 배정 API 그대로.
  //   살아 있는 애플 코드 링크(아이폰·안드)와 PC 는 조회하지 않고 예전 그대로.
  //   ★2026-12-22 «왜 움직였나» 페이지와 뉴스 피드(from=why_*·rss_*·smartnews_*), 검색 종목·실적 페이지(seo_*)는 예외 — «내 종목의 이유 보기»를 누른 사람에게 쿠폰 화면을 끼우지 않고 바로 스토어로 보낸다.
  //   ★2026-12-24 쿠폰을 약속한 링크에서만 — 코드가 붙은 링크·친구 초대/선물·이미 번호를 받은 사람. 그 밖의 링크(홈·글·영상)는 바로 Play.
  //     아무 링크에나 끼우던 화면은 설치 앞의 한 단계만 늘렸고, 무료 코드 체험은 결제로 이어지지 않았다. 신규는 앱 안 스토어 체험을 만난다.
  const couponPromised = !!code || isInviteFrom(fromTag) || request.cookies.get(COUPON_CLAIMED_COOKIE)?.value === '1';
  const androidCouponPage = hitPlatform === 'android' && couponPromised && fromTag !== 'share_why' && !/^(?:why|rss|smartnews|seo)_/.test(fromTag ?? '') && !(code && isLivePromoCode(code)) && androidCouponLive()
    && !UA_BOT_RE.test(ua) && !isPreviewBot(ua)
    && await playCouponScreenEligible({ claimed: request.cookies.get(COUPON_CLAIMED_COOKIE)?.value === '1', ip: clientIp(request.headers) });

  // PC 넘겨주기 QR 로 폰에서 들어온 것은 따로도 센다(원래 채널 집계는 위 recordHit 이 이미 했다).
  //   ★2026-10-04 G0: 코드 링크 PC 화면의 QR(…&code=…&via=qr)도 여기서 센다 — 그래서 코드 분기 «앞»으로 옮겼다(코드 없는 링크는 순서만 같고 동작 동일).
  const via = request.nextUrl.searchParams.get('via');
  if (hitPlatform !== 'desktop' && (via === 'qr' || via === 'send')) {
    after(() => recordQrHit(fromTag, via));
  }

  if (code) {
    // 코드 링크 클릭은 따로 센다 — 일반 클릭과 섞으면 «코드가 먹혔는지»를 영영 못 잰다.
    after(() => recordCodeHit(fromTag));   // 합계(mkt:attr:code:<from>:<날짜>) — 대시보드가 읽는 키, 그대로
    // ★2026-10-04 G0 기기별 + 사람 판정(clk:code:<from>:<날짜>, 필드 «<기기>|human» 등) — clk:sg 와 같은 규칙·같은 필드, EC2 전용 키
    after(() => recordClick('code', fromTag, clickFieldsNow));

    // ★2026-10-05 «쿠폰 화면»(대표 «쿠폰 받는 느낌» — 바로 스토어로 넘기면 그냥 무료 체험과 다를 게 없다).
    //   폰 + 우리 애플 맞춤 코드(채널 8종 + 크리에이터 형식 규칙 — linkPreview.isLivePromoCode, 만료 전)이면 302 대신 가벼운 서버 HTML(lib/marketing/couponHtml.ts):
    //   · 아이폰: 쿠폰 번호(이 코드)를 크게 + «쿠폰 적용하고 무료로 시작» = 애플 적용 주소(예전 302 목적지와 같은 주소)
    //   · 안드로이드: COUPON_ANDROID=1(기본 꺼짐)이고 Play 프로모션 종료 전일 때만 — «내 쿠폰 받기» → /api/coupon/claim 개인 번호.
    //     꺼져 있으면 아래 예전 동작(Play 설치 302) 그대로.
    //   남의 코드·만료 뒤·PC 는 이 분기를 타지 않는다(예전 그대로). 위 집계(코드 합계·clk:code)도 그대로 두고,
    //   화면 노출만 clk:coupon:<from>:<날짜> «<기기>|view:<사람 판정>» 한 칸을 더한다(단추는 /api/coupon/event 비콘).
    //   ⚠ 반드시 no-store + Vary: User-Agent(previewResponseInit) — CDN 이 이 HTML 을 PC·다른 기기에게 주면 안 된다.
    if (hitPlatform !== 'desktop' && ((isLivePromoCode(code) && (hitPlatform === 'ios' || androidCouponLive())) || androidCouponPage)) {
      const viewField = (clickFieldsNow[0] || `${hitPlatform}|human`).replace('|', '|view:');
      // ★2026-10-07 아이폰 «앱 안 브라우저»(Threads·Instagram 등 WKWebView)면 어느 앱인지도 같은 키에 한 칸(ios|app:<가족>) — 적용 단추가 App Store 로 안 넘어가는지(apply_stay)를 앱별로 본다. 사파리·PC·안드는 예전 그대로.
      const iosInApp = hitPlatform === 'ios' && isIosInAppBrowser(ua);
      const viewFields = iosInApp ? [viewField, `ios|app:${inAppFamily(ua, xrw)}`] : [viewField];
      after(() => recordClick('coupon', fromTag, viewFields));
      try {
        const html = couponHtml({
          platform: hitPlatform,
          lang: pageLang(),
          fromTag,
          code,
          appleRedeemUrl: appleRedeemUrl(code),
          playInstallUrl: playUrlWithReferrer(PLAY_STORE_URL, fromTag, 'signum', 'smartlink', 'code', campaignId),
          // ★2026-10-05 앱 안 안드로이드면 «Play 스토어에서 적용»·«쿠폰 없이 설치»가 intent(주) + https(보조) — lib/marketing/androidInApp.ts
          androidInApp,
          iosInApp,
          iosStayHint: iosInApp && iosStayHintFlag(),
          // ★2026-10-06 선물 링크의 초대자 id(검증됨) — 쿠폰 화면 단추·«내 쿠폰 받기» 비콘이 같은 초대자 칸에 더한다. 선물이 아니면 null(화면·비콘 예전 그대로)
          ref: giftRef,
        });
        if (androidInApp) {
          const fields = inAppViewFields(clickFieldsNow[0], inAppFamily(ua, xrw), 'coupon');
          after(() => recordClick('inapp', fromTag, fields));
        }
        return new NextResponse(html, previewResponseInit());
      } catch {
        /* 화면을 못 만들면 아래 예전 동작(아이폰 = 애플 적용 302 · 안드 = Play 설치 302) */
      }
    }

    // ★2026-10-04 G0 안드로이드: 예전엔 play.google.com/redeem?code=<애플 코드> 로 보냈다 — 애플 코드는 Play 에서 통하지 않는다.
    //   지금은 Play «설치»(기존 referrer 흐름 + utm_content=code). 구글 코드가 생기면(G2 뒤) 그때 코드별로 갈라 redeem 을 붙인다.
    if (hitPlatform === 'android') {
      const playCodeUrl = playUrlWithReferrer(PLAY_STORE_URL, fromTag, 'signum', 'smartlink', 'code', campaignId);
      // 앱 안 안드로이드는 같은 Play 주소를 intent 단추 화면으로(코드 문구는 넣지 않는다 — 애플 맞춤 코드는 Play 에서 쓰이지 않는다)
      if (androidInApp) { const page = inAppPage(playCodeUrl, 'code'); if (page) return page; }
      return NextResponse.redirect(playCodeUrl, 302);
    }
    if (hitPlatform === 'ios') {
      return NextResponse.redirect(appleRedeemUrl(code), 302);   // 예전과 같은 주소(캠페인 토큰 없음)
    }
    // ★2026-10-04 G0 PC: 예전엔 애플 적용 주소로 302 → 데스크톱은 itms-apps 로 튕겨 막다른 길이었다.
    //   지금은 «폰으로 찍으면 코드가 적용되는 QR»(같은 링크 + via=qr) + 코드 글자 + 손입력 안내 — lib/marketing/desktopHandoff.ts desktopRedeemHtml.
    //   ⚠ 반드시 no-store + Vary: User-Agent(previewResponseInit) — CDN 이 이 HTML 을 폰에게 주면 폰이 적용 화면으로 못 간다.
    try {
      const html = await desktopRedeemHtml({
        fromTag,
        code,
        lang: visitorLang(fromTag, request.nextUrl.searchParams.get('l'), request.headers.get('accept-language')),
        redeemUrl: appleRedeemUrl(code),
        // ★2026-10-05 우리 코드(만료 전)면 «쿠폰» 결 문구 — 폰으로 찍으면 위 쿠폰 화면이 열린다. 안드 안내는 안드 쿠폰이 켜졌을 때만 바뀐다.
        coupon: isLivePromoCode(code),
        androidCoupon: isLivePromoCode(code) && androidCouponLive(),
      });
      return new NextResponse(html, previewResponseInit());
    } catch {
      return NextResponse.redirect(appleRedeemUrl(code), 302);   // 화면을 못 만들면 예전 동작
    }
  }

  if (/android/i.test(ua)) {
    const playUrl = playUrlWithReferrer(PLAY_STORE_URL, fromTag, 'signum', 'smartlink', undefined, campaignId);
    // ★2026-11-05 코드 없는 링크의 안드로이드 쿠폰 화면(위 androidCouponPage) — «쿠폰 없이 설치»는 위 playUrl(utm_content 없음, 예전 302 와 같은 주소)
    if (androidCouponPage) {
      try {
        const html = couponHtml({ platform: 'android', lang: pageLang(), fromTag, code: '', appleRedeemUrl: '', playInstallUrl: playUrl, androidInApp, ref: giftRef });
        after(() => recordClick('coupon', fromTag, [(clickFieldsNow[0] || 'android|human').replace('|', '|view:')]));
        if (androidInApp) {
          const fields = inAppViewFields(clickFieldsNow[0], inAppFamily(ua, xrw), 'coupon');
          after(() => recordClick('inapp', fromTag, fields));
        }
        return new NextResponse(html, previewResponseInit());
      } catch { /* 화면을 못 만들면 아래 예전 동작 */ }
    }
    if (androidInApp) { const page = inAppPage(playUrl, 'link'); if (page) return page; }   // ★2026-10-05 앱 안 → intent 단추 화면
    return NextResponse.redirect(playUrl, 302);
  }
  if (hitPlatform === 'ios') {
    // iOS opens the native App Store sheet. CPP(ppid) + 캠페인(pt·ct=<from>·mt=8) — storeRedirect.appleStoreUrl
    return NextResponse.redirect(appleStoreUrl(APP_STORE_URL, fromTag, 'signum'), 302);
  }

  // ── PC: 스토어로 바로 보내지 않고 «폰으로 넘겨주기» 페이지를 보여준다 ──
  // ★2026-09-23 실측: 소셜 클릭의 81% 가 PC 였다(2일 83클릭 중 67). PC 에서 apps.apple.com 을 열면
  //   폰에 설치할 방법이 없다 — 발행을 늘려도 설치가 안 늘던 기계적 원인. 자세한 근거는 desktopHandoff.ts.
  //   ★2026-10-04 단순화: QR·«폰으로 보내기»는 12일 QR 1·보내기 0 이라 지웠다 — Play 원격 설치 버튼 + «App Store 에서 SIGNUM HQ 검색» 안내만.
  //   ★2026-12-26 아이폰 칸의 QR 은 되살렸고, iPadOS(맥 UA)는 App Store 로 바로 보낸다(근거 desktopHandoff.ts).
  //   ⚠ 반드시 no-store + Vary: User-Agent — CDN 이 이 HTML 을 폰에게 주면 폰이 스토어로 못 간다.
  try {
    const html = await desktopHandoffHtml({
      fromTag,
      // 태그로 못 정하면 브라우저 언어 — 중립 태그(home·bluesky 등)의 한국·일본 PC 방문자에게 영어를 주지 않는다(2026-09-30)
      lang: visitorLang(fromTag, request.nextUrl.searchParams.get('l'), request.headers.get('accept-language')),
      // PC 에서 Play 웹 «설치» → 내 폰 선택 = 원격 설치. 획득 보고서에서 따로 보이게 utm_medium=pc_play
      playStoreUrl: playUrlWithReferrer(PLAY_STORE_URL, fromTag || 'desktop', 'signum', 'pc_play', undefined, campaignId),
      appStoreUrl: appleStoreUrl(APP_STORE_URL, fromTag, 'signum'),
    });
    return new NextResponse(html, previewResponseInit());
  } catch {
    // 페이지를 못 만들면 예전처럼 앱스토어로 보낸다 — 넘겨주기 실패가 이동을 막으면 안 된다.
    return NextResponse.redirect(appleStoreUrl(APP_STORE_URL, fromTag, 'signum'), 302);
  }
}
