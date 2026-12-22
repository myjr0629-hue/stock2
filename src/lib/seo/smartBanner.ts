import { APPS } from '@/lib/seo/apps';

/**
 * 스마트 앱 배너·manifest 는 «<head> 안에» 직접 그린다 (2026-09-30 운영 실측)
 * Next 15.5 는 사람(htmlLimitedBots 밖)에게 메타데이터를 «스트리밍»한다 — /ko 아이폰·안드로이드 응답에서
 * <meta name="apple-itunes-app"> 와 <link rel="manifest"> 가 </head> 뒤 약 46KB 본문에 있었다(구글봇만 head).
 *   · 애플: 스마트 앱 배너 태그는 head 에 두라고 한다 — 본문·스크립트로 넣은 태그는 배너를 보장하지 않는다.
 *   · 크롬(Blink): manifest 는 head 의 <link rel=manifest> 만 읽는다 → related_applications(Play 앱 설치 안내)가 안 뜬다.
 * 유입 1위가 자사 웹(from=home)이라 설치 전환의 첫 관문이다. 정적 태그라 속도 영향은 없다.
 * 앱 고르기(2026-12-23): 앱 전용 소개 페이지(/undercurrent·/wim)만 그 앱, 종목·개념·허브를 포함한 나머지는 SIGNUM —
 *   종목 페이지 본문의 설치 버튼·기능(내 종목·옵션 자료)이 SIGNUM 이라 배너만 다른 앱이면 한 화면에서 두 앱을 권하게 된다.
 */
export function smartBannerAppId(path: string): string {
  const rest = path.replace(/^\/(en|ko|ja)(?=\/|$)/, '') || '/';
  if (/^\/undercurrent(\/|$)/.test(rest)) return APPS.undercurrent.appleId;
  if (/^\/wim(\/|$)/.test(rest)) return APPS.wim.appleId;
  return APPS.signum.appleId;
}
