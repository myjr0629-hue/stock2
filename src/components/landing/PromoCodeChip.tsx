"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { promoCodeLimit } from "@/lib/marketing/promoLimit";
import { ANDROID_POOL_SIZE, PLAY_PROMO_END } from "@/lib/marketing/coupon";

/**
 * 홈 히어로 «리딤 코드» 칩 — 설계 REDEEM-DESIGN §4.1 (2026-10-04 작성, 2026-10-05 운영 ON).
 *
 * 켜는 조건(전부):
 *   · 기능 플래그 NEXT_PUBLIC_WEB_PROMO_CHIP 가 "0" 이 아니다 — ★2026-10-05 기본 ON(대표 10/5 00시대 «리딤 활용 극대화» 승인,
 *     코드 WEBPRO 발급 10/5 00:59 KST). 끄기(롤백) = Vercel 환경변수 NEXT_PUBLIC_WEB_PROMO_CHIP=0 + 재배포, 또는 이 커밋 되돌리기.
 *     미리보기 확인용 ?promochip=1 은 운영 도메인(signumhq.com) «밖»에서만 듣는다(플래그 0 인 미리보기에서 켜 볼 때).
 *   · 안드로이드가 아니다 — 안드로이드에 줄 코드가 없다(«무료» 약속 금지). 칩 문구에도 «iPhone» 을 앞에 쓴다.
 *   · 우리 앱(네이티브 셸) 안이 아니다 — Capacitor.isNativePlatform() 우선, 쿠키 sig_native=1 폴백(PhLaunchBanner 와 같은 판정).
 *     셸은 /app-view 로 시작하니 홈을 볼 일이 거의 없지만, 혹시 홈에 닿아도 앱 안에는 그리지 않는다(앱·웹 분리).
 *   · 만료 전 — 오퍼 코드 만료 2026-10-31 07:00 UTC(= 10/30 PT 자정). 가짜 카운트다운 없음(만료일 외 시계 없음).
 * 고지: «무료» 문장 «안»에 자동 갱신 가격(설계 §10.7-3, FTC «Free» 지침·한국 숨은 갱신). 웹 EN 은 지역 가격이 달라 «regular price (US$9.99/mo)».
 * 희소성·마감은 «진짜»만: 선착순 500명 = 애플이 코드 WEBPRO 에 강제하는 사용 한도 · 10/30 = 실제 만료(PT). 남은 수·타이머는 쓰지 않는다.
 * 링크: /app?from=home_hero_code&code=WEBPRO — 새 태그라 기존 배지(home_hero) 클릭 기준선을 오염시키지 않는다.
 *   /app 이 기기별로 보낸다: 아이폰 → «쿠폰 화면»(2026-10-05, 쿠폰 번호 + «쿠폰 적용하고 무료로 시작») · PC → 코드가 든 QR 화면
 *   · 안드로이드 → 안드 쿠폰이 켜졌을 때만 칩이 보이고, 누르면 «내 쿠폰 받기»(개인 일회용 Play 번호) 쿠폰 화면.
 *   둘째 줄 행동 문구도 기기에 맞춘다: 폰 «탭해서 내 쿠폰 열기» · PC «아이폰 카메라로 QR».
 * ★2026-10-05 문구를 «쿠폰 받기» 결로(대표 «쿠폰 받는 느낌이 들게»). 안드로이드 노출은 서버 COUPON_ANDROID=1 과 «같이» 켜진다 —
 *   next.config.mjs 가 빌드 때 같은 값을 NEXT_PUBLIC_COUPON_ANDROID 로 넘긴다(환경변수 하나 · 재배포 필요). 기본 꺼짐.
 * 레이아웃: 플래그 ON 이면 서버에서도 그려 아이폰·PC(대다수)에 레이아웃 이동이 없다. 안드로이드·앱·만료만 마운트 뒤 숨긴다.
 *   플래그 OFF("0") 면 감싸는 요소까지 없다 — 칩 이전 화면과 한 픽셀도 다르지 않다.
 */
/** 플래그 해석 — "0" 만 끔(순수 함수, 시험 대상). */
export function flagFromEnv(v: string | undefined): boolean {
  return v !== "0";
}
const FLAG_ON = flagFromEnv(process.env.NEXT_PUBLIC_WEB_PROMO_CHIP);
const EXPIRES_AT = Date.parse("2026-10-31T07:00:00Z");
/** 안드로이드 칩 — 서버 COUPON_ANDROID=1 과 같은 값(next.config.mjs env). 끄면(기본) 안드로이드에는 예전처럼 칩이 없다. */
const ANDROID_ON = process.env.NEXT_PUBLIC_COUPON_ANDROID === "1";
/** 안드로이드 칩 마감 — Play 종료와 칩 링크 코드(WEBPRO) 만료 중 이른 쪽. ★2026-11-05 PLAY_PROMO_END 를 12/31 로 올렸지만
 *  칩 링크 코드 WEBPRO 와 문구(«10/30까지»·선착순)는 10/31 에 끝났다 — 칩만 다시 켜져 끝난 코드를 약속하지 않게 애플 만료로도 막는다. */
const ANDROID_EXPIRES_AT = Math.min(PLAY_PROMO_END, EXPIRES_AT);
const PROD_HOST_RE = /(^|\.)signumhq\.com$/i;
const n = (v: number) => v.toLocaleString("en-US");

type ChipCopy = { lead: string; free: string; renew: string; actPhone: string; actPc: string; terms: string };
// 숫자는 «실제 한도»만 — 아이폰 = 코드별 애플 한도 · 안드로이드 = 서버 풀의 Play 일회용 번호 수(lib/marketing/coupon)
const COPY = (code: string | null): Record<"ko" | "en" | "ja", ChipCopy> => ({
  ko: {
    lead: "iPhone",
    free: "🎟 PRO 1개월 무료 쿠폰 받기",
    renew: ", 이후 월 ₩11,900 자동 갱신 · 언제든 해지",
    actPhone: "탭해서 내 쿠폰 열기",
    actPc: "아이폰 카메라로 QR → 쿠폰 적용",
    terms: `광고 없음 + 내 종목 100개(무료 5개) · 선착순 ${n(promoCodeLimit(code))}명 · 10/30까지`,
  },
  en: {
    lead: "iPhone",
    free: "🎟 Get your 1-month free PRO coupon",
    renew: ", then the regular price (US$9.99/mo) — cancel anytime",
    actPhone: "Tap to open your coupon",
    actPc: "Scan the QR with your iPhone",
    terms: `No ads + 100 watchlist tickers (free: 5) · first ${n(promoCodeLimit(code))} · until Oct 30`,   // «Oct 30» 이 두 줄로 갈리지 않게
  },
  ja: {
    lead: "iPhone",
    free: "🎟 PRO 1か月無料クーポンを受け取る",
    renew: "、以降は月額¥1,280で自動更新・いつでも解約可",
    actPhone: "タップでクーポンを開く",
    actPc: "iPhoneのカメラでQRを読み取り",
    terms: `広告なし + マイ銘柄100件(無料は5件) · 先着${n(promoCodeLimit(code))}名 · 10/30まで`,
  },
});
/** 안드로이드 판 — Play 30일 무료 · 개인 일회용 번호(서버 풀) · 10/30까지. PC 문구는 없다(안드로이드 UA 에만 쓴다). */
const COPY_ANDROID: Record<"ko" | "en" | "ja", Omit<ChipCopy, "actPc">> = {
  ko: {
    lead: "Android",
    free: "🎟 PRO 30일 무료 쿠폰 받기",
    renew: ", 이후 월 ₩11,900 자동 갱신 · 언제든 해지",
    actPhone: "탭해서 내 쿠폰 번호 받기",
    terms: `광고 없음 + 내 종목 100개(무료 5개) · 선착순 ${n(ANDROID_POOL_SIZE)}명 · 10/30까지`,
  },
  en: {
    lead: "Android",
    free: "🎟 Get your 30-day free PRO coupon",
    renew: ", then the regular price (US$9.99/mo) — cancel anytime",
    actPhone: "Tap to get your own code",
    terms: `No ads + 100 watchlist tickers (free: 5) · first ${n(ANDROID_POOL_SIZE)} · until Oct 30`,
  },
  ja: {
    lead: "Android",
    free: "🎟 PRO 30日間無料クーポンを受け取る",
    renew: "、以降は月額¥1,280で自動更新・いつでも解約可",
    actPhone: "タップで自分のコードを受け取る",
    terms: `広告なし + マイ銘柄100件(無料は5件) · 先着${n(ANDROID_POOL_SIZE)}名 · 10/30まで`,
  },
};

/** 미리보기 확인용 켜기 — 운영 도메인에서는 절대 켜지지 않는다(순수 함수, 시험 대상). */
export function previewOverride(hostname: string, search: string): boolean {
  if (PROD_HOST_RE.test(hostname)) return false;
  try { return new URLSearchParams(search).get("promochip") === "1"; } catch { return false; }
}

/** 보일지 — 플래그(또는 미리보기 켜기) · 우리 앱 안 아님 · 만료 전 · 안드로이드는 안드 쿠폰이 켜졌을 때만 (순수 함수, 시험 대상). */
export function chipVisible(opts: { flag: boolean; override: boolean; ua: string; now: number; native?: boolean; androidOn?: boolean }): boolean {
  if (!opts.flag && !opts.override) return false;
  if (opts.native) return false;
  if (/android/i.test(opts.ua)) return !!opts.androidOn && opts.now < ANDROID_EXPIRES_AT;
  return opts.now < EXPIRES_AT;
}

/** 아이폰(아이팟 포함)인가 — 둘째 줄 행동 문구용. iPadOS 사파리는 맥 UA 라 PC 문구(QR)가 맞다(/app 도 PC 화면을 준다). */
export function isIphoneUa(ua: string): boolean {
  return /iphone|ipod/i.test(ua);
}

/** 우리 앱(네이티브 셸) 안인가 — PhLaunchBanner 와 같은 판정(Capacitor 우선, 쿠키·html 클래스 폴백). */
function detectNative(): boolean {
  try { if (require("@capacitor/core").Capacitor.isNativePlatform()) return true; } catch { /* 웹 */ }
  try {
    if (typeof document === "undefined") return false;
    const cl = document.documentElement.classList;
    return document.cookie.includes("sig_native=1")
      || cl.contains("native-app") || cl.contains("native-android") || cl.contains("native-ios");
  } catch { return false; }
}

export function PromoCodeChip({ href }: { href: string }) {
  const locale = useLocale();
  const lk = locale === "ko" || locale === "ja" ? locale : "en";
  // 끝난 쿠폰은 서버 첫 화면에도 넣지 않는다 — 마운트 뒤에만 숨기면 잠깐 보였다 사라지고, 검색 로봇은 끝난 «무료» 약속을 읽는다(12/24).
  const [show, setShow] = useState(() => FLAG_ON && Date.now() < EXPIRES_AT);
  const [pc, setPc] = useState(false);   // 서버 렌더는 아이폰 문구(폰 클릭의 대다수) — PC 는 마운트 뒤 QR 문구로
  const [android, setAndroid] = useState(false);
  useEffect(() => {
    let on = false;
    try {
      const ua = navigator.userAgent;
      on = chipVisible({
        flag: FLAG_ON,
        override: previewOverride(window.location.hostname, window.location.search),
        ua,
        now: Date.now(),
        native: detectNative(),
        androidOn: ANDROID_ON,
      });
      const isAndroid = /android/i.test(ua);
      setAndroid(isAndroid);
      setPc(!isAndroid && !isIphoneUa(ua));
    } catch { on = false; }
    setShow(on);
  }, []);
  if (!show) return null;
  let code: string | null = null;
  try { code = new URL(href, "https://www.signumhq.com").searchParams.get("code"); } catch { /* 기존 기본 한도 */ }
  const c: ChipCopy = android ? { ...COPY_ANDROID[lk], actPc: COPY_ANDROID[lk].actPhone } : COPY(code)[lk];
  return (
    <div className="mb-6 flex justify-center px-1">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-promo-chip="home_hero_code"
        data-promo-platform={android ? "android" : pc ? "pc" : "iphone"}
        className="inline-flex max-w-full flex-col items-center gap-1 rounded-2xl border border-[#fbbf24]/40 bg-[#fbbf24]/[0.08] px-4 py-2.5 text-center transition-colors hover:border-[#fbbf24]/70 hover:bg-[#fbbf24]/[0.14]"
      >
        <span className={`text-[13px] font-semibold leading-snug text-[#fde68a]${locale === "ko" ? " break-keep" : ""}`}>
          <span className="mr-1.5 rounded-md bg-[#fbbf24] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#1a1306] align-[1px]">
            {c.lead}
          </span>{" "}
          {c.free}
          <span className="font-medium text-[#fde68a]/90">{c.renew}</span>
        </span>
        <span className={`text-[11px] leading-snug text-slate-400${locale === "ko" ? " break-keep" : ""}`}>
          <span className="font-semibold text-[#fbbf24]">{pc ? c.actPc : c.actPhone}</span>
          {" · "}
          {c.terms}
        </span>
      </a>
    </div>
  );
}
