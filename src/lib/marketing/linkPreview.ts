import type { StoreApp } from './storeRedirect';
import { promoExpiry, promoExpiryDate } from './promoExpiry';
import { APPLE_CODE_LIMIT, promoCodeLimit } from './promoLimit';

/**
 * 스마트링크 «링크 미리보기» 공용 모듈.
 *
 * ★2026-09-20 만들어진 이유: 이 기계가 `/app`(SIGNUM)에만 있었고 `/app-uc`·`/app-wim` 에는
 *   **한 줄도 없었다.** 그래서 UC·WIM 링크는 카카오톡·슬랙·X·블루스카이 어디에 붙여도
 *   «카드 없이 맨 URL»로 떴다. 게다가 그 두 라우트는 봇 요청도 recordHit 로 세고 있어
 *   클릭 수까지 부풀리고 있었다(메인 라우트는 봇을 세지 않는다).
 *
 *   같은 것을 세 군데에 각각 붙이면 또 갈라진다 → 여기 한 곳에 둔다(§사례가 아니라 종류를 고친다).
 */

export const PREVIEW_BOT_RE =
  /LinkedInBot|facebookexternalhit|Facebot|Twitterbot|Slackbot|Discordbot|TelegramBot|WhatsApp|kakaotalk-scrap|Kakao|Bluesky|cardyb|redditbot|Pinterest|Embedly|vkShare|Quora Link Preview|Applebot|Googlebot|bingbot|Mastodon|Threads|Yeti|Daumoa|line-?poker|Iframely|SkypeUriPreview|Viber|Snapchat/i;

// 한국어·일본어 채널 태그. 카드 언어를 여기서 고른다(`&l=ko` 같은 명시값이 항상 우선).
const KO_TAGS = /_kr$|_ko$|^x_kr$|^naver|^okky$|^daum|^tistory$|^fmkorea$|^dcinside$|^kr_/;
const JA_TAGS = /_jp$|^note$|^quora_jp|^x_jp$|^qiita$|^zenn$|^hatena|^mybest|^jp_/;

export type PreviewLang = 'en' | 'ja' | 'ko';

/**
 * 사람(PC) 화면용 언어 — ?l= 이 있으면 그것, 태그가 한·일이면 그것, 아니면 브라우저 언어(Accept-Language 첫 항목).
 *   태그만 보면 from=home·bluesky 같은 중립 태그의 한국·일본 PC 방문자가 영어 화면을 받았다(2026-09-30).
 */
export function visitorLang(fromTag: string | null, explicit: string | null, acceptLanguage: string | null): PreviewLang {
  const byTag = previewLang(fromTag, explicit);
  if (byTag !== 'en' || explicit === 'en') return byTag;
  const first = (acceptLanguage || '').split(',')[0]?.trim().toLowerCase() || '';
  return first.startsWith('ko') ? 'ko' : first.startsWith('ja') ? 'ja' : 'en';
}

export function previewLang(fromTag: string | null, explicit: string | null): PreviewLang {
  if (explicit === 'ja' || explicit === 'ko' || explicit === 'en') return explicit;
  const f = fromTag || '';
  if (JA_TAGS.test(f)) return 'ja';
  if (KO_TAGS.test(f)) return 'ko';
  return 'en';
}

export type Copy = { title: string; desc: string };

/**
 * 앱별 카드 문구. 예측·투자권유 표현은 넣지 않는다(스토어·플랫폼 공통 안전선).
 * 이미지: SIGNUM 만 전용 1200×675 카드가 있고, UC·WIM 은 1024² 아이콘뿐이라
 *         카드 종류를 `summary`(작은 정사각)로 내린다 — 가로 카드에 정사각을 넣으면 잘린다.
 *         전용 카드가 생기면 `image.wide` 를 채우고 그때 summary_large_image 로 올린다.
 */
export const COPY: Record<StoreApp, Record<PreviewLang, Copy>> = {
  signum: {
    en: {
      title: 'SIGNUM HQ — stock market app: real-time prices & AI analysis',
      desc: 'Real-time prices for your US stocks (regular hours), a one-line AI read on what to watch in each, market news, a morning AI brief, a closing report, the earnings calendar and alerts. Free on iOS & Android, no account needed.',
    },
    ja: {
      title: 'SIGNUM HQ — 米国株アプリ｜株価リアルタイム・AI分析',
      desc: 'マイ銘柄の株価をリアルタイムで（通常取引時間）、いま見るべきポイントをAIが一行で。ニュース・朝のAIブリーフ・引け後レポート・決算日程・通知。iOS・Android 無料、登録不要。',
    },
    ko: {
      title: 'SIGNUM HQ — 미국주식 앱: 실시간 주가·AI 분석',
      desc: '내 종목 실시간 주가(정규장), 지금 볼 포인트를 AI가 한 줄로 해석. 미국 증시 뉴스·아침 AI 브리핑·장마감 리포트·실적 일정·알림. iOS·Android 무료, 가입 없이 바로.',
    },
  },
  uc: {
    en: {
      title: 'Undercurrent — where the news and the money disagree',
      desc: 'A daily brief that puts each headline next to what the money actually did: options flow, dark pool share and short volume for the same name. Free on iOS & Android, no account needed.',
    },
    ja: {
      title: 'Undercurrent — ニュースとマネーが食い違うところ',
      desc: '見出しの横に「実際のお金の動き」を並べる毎日のブリーフ。同じ銘柄のオプションフロー・ダークプール比率・空売り出来高まで。iOS・Android 無料、登録不要。',
    },
    ko: {
      title: 'Undercurrent — 뉴스와 돈이 어긋나는 지점',
      desc: '헤드라인 옆에 «돈이 실제로 한 일»을 나란히 놓는 데일리 브리프. 같은 종목의 옵션 플로우·다크풀 비중·공매도량까지. iOS·Android 무료, 가입 없이 바로.',
    },
  },
  wim: {
    en: {
      title: "Why'd It Move? — learn market structure by quiz",
      desc: "Each day, one real move from the US market and the mechanism behind it — sessions, earnings timing, options expiry, dealer hedging. 30 seconds a day. Free on iOS & Android, no account needed.",
    },
    ja: {
      title: "Why'd It Move? — クイズで学ぶ市場の仕組み",
      desc: '毎日ひとつ、米国市場で実際に起きた値動きとその仕組み（セッション・決算のタイミング・オプション満期・ディーラーのヘッジ）。1日30秒。iOS・Android 無料、登録不要。',
    },
    ko: {
      title: "Why'd It Move? — 퀴즈로 배우는 시장의 구조",
      desc: '하루 하나, 미국 시장에서 실제로 일어난 움직임과 그 원리(세션·실적 시점·옵션 만기·딜러 헤지). 하루 30초. iOS·Android 무료, 가입 없이 바로.',
    },
  },
};

const SITE = 'https://www.signumhq.com'; // www 직접 — 이미지 스크래퍼가 apex→www 307 을 안 따라갈 수 있다

/** 앱별 og:image. wide 가 있으면 큰 가로 카드, 없으면 아이콘 + 작은 카드. */
const IMAGE: Record<StoreApp, { wide?: (lang: PreviewLang) => string; square: string }> = {
  signum: { wide: (l) => `${SITE}/promo/card-app-${l}.png`, square: `${SITE}/app-icons/signum.png` },
  // ★2026-09-20(2차) — 「한글 TTF 가 없어 못 한다」는 내 판단이 틀렸다. Google Fonts 의
  //   `text=` 서브셋이 TTF 를 준다(한국어 9.5KB). 방법이 막힌 것을 못 한다고 적었던 것.
  //   → /api/og/app 로 1200×675 카드를 즉석 생성해 UC·WIM 도 풀카드로 올린다.
  uc: { wide: (l) => `${SITE}/api/og/app?app=uc&l=${l}`, square: `${SITE}/app-icons/uc.png` },
  wim: { wide: (l) => `${SITE}/api/og/app?app=wim&l=${l}`, square: `${SITE}/app-icons/wim-1024.png` },
};

export const SITE_NAME: Record<StoreApp, string> = {
  signum: 'SIGNUM HQ',
  uc: 'Undercurrent',
  wim: "Why'd It Move?",
};

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * ★2026-10-05 리딤 코드 링크 카드 — `/app?…&code=<우리 맞춤 코드>` 를 붙이면 링크 카드도 «PRO 1개월 무료»를 보여 준다
 *   (note·네이버·카카오톡처럼 링크가 큰 카드로 펴지는 곳). 문구 규칙은 웹 칩과 같다: «무료» 문장 안에 자동 갱신 가격 ·
 *   코드별 선착순 한도(애플이 코드에 강제하는 한도)·코드별 만료일 전날만 · 아이폰 전용 명시. 카드 이미지엔 채널 코드가 없다(공용).
 *   우리 코드가 아니거나 만료 뒤면 route 가 promo 를 주지 않아 예전 카드 그대로다.
 */
export function promoCopy(lang: PreviewLang, code: string | null): Copy {
  const date = promoExpiryDate(code, lang);
  const limit = promoCodeLimit(code).toLocaleString('en-US');
  const copy: Record<PreviewLang, Copy> = {
    en: {
      title: `SIGNUM HQ PRO — 1 month free · first ${limit} · until ${date} (iPhone)`,
      desc: 'PRO (no ads + 100-ticker watchlist) is free for your first month, then the regular price (US$9.99/mo) — auto-renews, cancel anytime. One tap on iPhone installs and applies. US stock app: market-hours live prices & AI analysis.',
    },
    ja: {
      title: `SIGNUM HQ PRO 1か月無料 — 先着${limit}名・${date}まで(iPhone)`,
      desc: 'PRO(広告なし+マイ銘柄100件)が最初の1か月無料、以降は月額¥1,280で自動更新(いつでも解約可)。iPhoneならタップ1回でインストール+適用。通常取引時間のリアルタイム株価とAI分析の米国株アプリ。',
    },
    ko: {
      title: `SIGNUM HQ PRO 1개월 무료 — 선착순 ${limit}명 · ${date}까지(아이폰)`,
      desc: 'PRO(광고 없음 + 내 종목 100개)를 첫 달 무료로, 이후 월 ₩11,900 자동 갱신(언제든 해지). 아이폰에서 탭 한 번이면 설치 + 적용. 정규장 실시간 주가·AI 분석 미국주식 앱.',
    },
  };
  return copy[lang];
}
export const PROMO_COPY: Record<PreviewLang, Copy> = {
  en: promoCopy('en', null), ja: promoCopy('ja', null), ko: promoCopy('ko', null),
};
export const promoImageUrl = (l: PreviewLang, code: string | null) =>
  promoExpiryDate(code, l) === promoExpiryDate(null, l) && promoCodeLimit(code) === APPLE_CODE_LIMIT
    ? `${SITE}/promo/redeem-card-${l}.png`
    : `${SITE}/api/og/promo?l=${l}&code=${encodeURIComponent((code || '').trim().toUpperCase())}`;

/**
 * ★2026-10-14 «친구 초대·선물» 링크(/app?from=gift|share_*&code=<선물 코드>)의 카드 — 위 PROMO_COPY·redeem-card 는 «아이폰 전용·선착순 500명» 채널 코드용이라
 *   카카오톡으로 선물을 받은 안드로이드 친구가 «내 것이 아니다»로 읽었다(10/7~10/13 선물 링크 사람 열람 10건 전부 아이폰·안드 0 — 서버 안드 쿠폰 풀은 켜져 있었다).
 *   그래서 «누가 보낸 선물 + 첫 달 무료 + (안드로이드 쿠폰이 켜져 있으면) 아이폰·안드로이드 모두»를 먼저 말한다. 안드 쿠폰이 꺼져 있으면 «아이폰»만(사실대로).
 *   규칙은 웹 칩·쿠폰 화면과 같다: «무료» 문장 안에 자동 갱신 가격 · «선착순»·남은 수·타이머 없음. 가격은 언어별 «정가»(아이폰 KRW/JPY/USD 월 정가 — PROMO_COPY 와 같은 값).
 */
export function inviteCardCopy(lang: PreviewLang, android: boolean): Copy {
  switch (lang) {
    case 'ko':
      return {
        title: 'SIGNUM HQ PRO 1개월 무료 — 친구가 보낸 선물',
        desc: android
          ? '링크로 설치하면 PRO(광고 없음 + 내 종목 100개)를 첫 달 무료로, 이후 월 ₩11,900 자동 갱신(언제든 해지). 아이폰·안드로이드 모두 쓸 수 있어요. 정규장 실시간 주가·AI 분석 미국주식 앱.'
          : '링크로 설치하면 PRO(광고 없음 + 내 종목 100개)를 첫 달 무료로, 이후 월 ₩11,900 자동 갱신(언제든 해지). 아이폰에서 탭 한 번이면 설치 + 적용. 정규장 실시간 주가·AI 분석 미국주식 앱.',
      };
    case 'ja':
      return {
        title: 'SIGNUM HQ PRO 1か月無料 — 友だちからのプレゼント',
        desc: android
          ? 'リンクからインストールすると、PRO(広告なし+マイ銘柄100件)が最初の1か月無料、以降は月額¥1,280で自動更新(いつでも解約可)。iPhone・Androidどちらでも使えます。通常取引時間のリアルタイム株価とAI分析の米国株アプリ。'
          : 'リンクからインストールすると、PRO(広告なし+マイ銘柄100件)が最初の1か月無料、以降は月額¥1,280で自動更新(いつでも解約可)。iPhoneならタップ1回でインストール+適用。通常取引時間のリアルタイム株価とAI分析の米国株アプリ。',
      };
    default:
      return {
        title: 'SIGNUM HQ PRO, first month free — a gift from a friend',
        desc: android
          ? 'Install via this link and PRO (no ads + 100-ticker watchlist) is free for your first month, then the regular price (US$9.99/mo) — auto-renews, cancel anytime. Works on iPhone and Android. US stock app: market-hours live prices & AI analysis.'
          : 'Install via this link and PRO (no ads + 100-ticker watchlist) is free for your first month, then the regular price (US$9.99/mo) — auto-renews, cancel anytime. One tap on iPhone installs and applies. US stock app: market-hours live prices & AI analysis.',
      };
  }
}
const INVITE_IMAGE = (l: PreviewLang, android: boolean) => `${SITE}/api/og/invite?l=${l}&a=${android ? 1 : 0}`;

/** «살아 있는 우리 맞춤 코드»인가 — 오퍼 «SIGNUM PRO 1 Month Free (Launch)»(ASC 51bd34ef) 의 채널 맞춤 코드 8종 + 크리에이터 맞춤 코드(아래 형식 규칙),
 *  기존 만료 2026-10-31 00:00 PT(= 07:00 UTC), SIGNUMPRO 연장은 promoExpiry의 단일 정의를 사용한다. 호출자: /app(쿠폰 화면·링크 카드·PC 안내) — 남의 코드·만료 뒤는 전부 예전 동작.
 *  ★2026-10-06 크리에이터 코드 25종은 «값»을 이 공개 저장소에 쓰지 않는다 — 전부 영문 대문자 4~13자 + 끝 «PRO» 로 만들었으므로 형식 규칙으로 판정한다.
 *    채널 코드 8종은 그 규칙 밖(XPRO·WEBPRO 는 4자 미만, NOTEJP 는 PRO 아님)이라 목록을 그대로 둔다. 코드를 새로 만들면 규칙에 맞게 만들거나 여기에 더한다. */
const LIVE_PROMO_CODES = new Set(['WEBPRO', 'THREADSPRO', 'XPRO', 'XJPPRO', 'BSKYPRO', 'NOTEJP', 'NAVERPRO', 'IHPRO']);
/** 크리에이터 맞춤 코드 형식 — 영문 대문자 4~13자 + «PRO»(전체 7~16자). 정규화 없이 «그대로» 검사한다(소문자·숫자·다른 꼬리는 아님). */
export const CREATOR_PROMO_CODE_RE = /^[A-Z]{4,13}PRO$/;
export function isCreatorPromoCode(code: string): boolean {
  return CREATOR_PROMO_CODE_RE.test(code);
}
export function isLivePromoCode(raw: string | null, now = Date.now()): boolean {
  const code = (raw || '').trim().toUpperCase();   // 채널 코드 8종과 같은 정규화(소문자 링크도 같은 코드)
  return (LIVE_PROMO_CODES.has(code) || isCreatorPromoCode(code)) && now < promoExpiry(code).validUntil;
}

/** 애플에서 «이미 끝난» 우리 코드인가 — /app 이 이런 코드를 애플 적용 주소로 보내면 «사용할 수 없음» 화면에서 막힌다(2026-12-23).
 *  끝난 코드는 «코드 없는 링크»로 보고 스토어 앱 화면으로 보낸다. 개인 일회용 번호(18자)와 모르는 코드는 여기 걸리지 않는다.
 *  크리에이터 형식 코드는 표시용 기본 만료(10/31) 뒤에도 애플에서 12/31까지 살아 있는 것이 있어 그 날까지는 예전처럼 적용 주소로 보낸다.
 *  ⚠ 2027년에 같은 형식의 코드를 새로 만들면 promoExpiry 에 만료일을 등록해야 링크가 적용 주소로 간다. */
const CREATOR_CODES_END = Date.parse('2027-01-01T00:00:00-08:00');
export function isEndedPromoCode(raw: string | null, now = Date.now()): boolean {
  const code = (raw || '').trim().toUpperCase();
  const { validUntil } = promoExpiry(code);
  if (LIVE_PROMO_CODES.has(code)) return now >= validUntil;
  return isCreatorPromoCode(code) && now >= Math.max(validUntil, CREATOR_CODES_END);
}

export function previewHtml(
  app: StoreApp,
  lang: PreviewLang,
  canonical: string,
  storeUrl: string,
  promo = false,
  /** ★2026-10-14 친구 초대·선물 링크면 {android: 안드로이드 쿠폰이 켜져 있나} — 전용 카드(inviteCardCopy·/api/og/invite). false = 예전 카드 그대로 */
  invite: false | { android: boolean } = false,
  /** ★2026-11-01 공개 캠페인 링크 카드 — 제목·설명을 직접 준다(이미지는 기본 앱 카드). 없으면 예전 카드 그대로. */
  copy?: Copy,
): string {
  const usePromo = !copy && promo && app === 'signum';
  const useInvite = usePromo && invite !== false;
  let code: string | null = null;
  if (usePromo && !useInvite) {
    try {
      code = new URL(canonical).searchParams.get('code');
    } catch {
      // 상대·비정상 canonical은 기존 코드 없는 프로모션 카드로 처리한다.
    }
  }
  const c = copy ? copy : useInvite ? inviteCardCopy(lang, (invite as { android: boolean }).android)
    : usePromo ? promoCopy(lang, code) : COPY[app][lang];
  const img = IMAGE[app];
  const wide = useInvite ? INVITE_IMAGE(lang, (invite as { android: boolean }).android) : usePromo ? promoImageUrl(lang, code) : img.wide?.(lang);
  const imgUrl = wide || img.square;
  const card = wide ? 'summary_large_image' : 'summary';
  const dims = wide
    ? '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="675">'
    : '<meta property="og:image:width" content="1024"><meta property="og:image:height" content="1024">';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<title>${esc(c.title)}</title>
<meta name="description" content="${esc(c.desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE_NAME[app])}">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(c.desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${imgUrl}">
${dims}
<meta name="twitter:card" content="${card}">
<meta name="twitter:title" content="${esc(c.title)}">
<meta name="twitter:description" content="${esc(c.desc)}">
<meta name="twitter:image" content="${imgUrl}">
<meta http-equiv="refresh" content="0;url=${esc(storeUrl)}">
</head><body><a href="${esc(storeUrl)}">${esc(c.title)}</a></body></html>`;
}

/**
 * 미리보기 봇용 응답. ★반드시 캐시 불가로 내보낸다.
 * Vercel CDN 은 URL 단위로 캐시하고 Vary 에 User-Agent 가 없다 → 캐시 가능하게 내면
 * 봇이 한 번 긁은 뒤 «사람»도 이 HTML 을 받고, meta refresh 한 곳으로만 갈 수 있게 된다
 * (2026-09-20 실측: 안드로이드 사용자가 apps.apple.com 으로 보내져 설치를 못 했다).
 */
export function previewResponseInit(): ResponseInit {
  return {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store, max-age=0',
      vary: 'User-Agent',
    },
  };
}
