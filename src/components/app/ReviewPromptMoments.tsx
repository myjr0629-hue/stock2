'use client';

// ============================================================================
// ReviewPromptMoments — 스토어 평점 요청 «순간» 세 곳을 앱 레이아웃에 «하나만» 건다
// ----------------------------------------------------------------------------
// 화면에 아무것도 그리지 않는다(null). 판단은 전부 lib/app/reviewMoments.ts — 이유·근거·광고 겹침 점검은 거기 있다.
//   ① 앱 세션 횟수 — 웹뷰 세션당 1회 세기만. 사용일·실행 횟수 요청은 «종목·분석을 읽고 하단 탭 화면으로 옮긴 뒤»에 (12/23)
//   ② 내 종목 담기 2번째 — starActions.addStar 성공 끝의 'sg:watchlist-added' 를 받아서, 3초 뒤
//   ③ ✦AI 한 줄을 눌러 종목 화면으로 간 2번째 — 오늘 볼 것 카드·전체 페이지·내 종목 행이 쏘는 'sg:ai-line-opened' 를 받아서, 3.5초 뒤 (10/13)
// 요청은 기존 useReviewPrompt «그대로»(OS 제공 시트만 · 네이티브에서만). 웹에서는 아무 일도 하지 않는다.
// ============================================================================

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useReviewPrompt } from '@/hooks/useReviewPrompt';
import { maybePromptReview, promptRatingMoment } from '@/lib/native/capacitorBridge';
import {
  isBenignWindowError, markRatingError, proMomentEligible, PRO_ACTIVATED_EVENT, PRO_MOMENT_DELAY_MS, RATING_MOMENT_PRO, ratingSessionEligible, whenNoModal,
} from '@/lib/app/ratingMoments';
import {
  AI_LINE_REVIEW, APP_SESSION_REVIEW, WATCH_ADD_REVIEW, hasReadValue, isTabScreen, noteScreenLeft, runSessionMoment, subscribeAiLineMoment, subscribeWatchAddMoment,
} from '@/lib/app/reviewMoments';
import { reportReviewCapability } from '@/lib/app/reviewBeacon';

// 첫 실행(누적 세션 1)이거나 이번 세션에 오류가 있었으면 담기 직후에 묻지 않는다
const WATCH_ADD_MOMENT = {
  ...WATCH_ADD_REVIEW,
  eligible: () => { try { return ratingSessionEligible(localStorage, sessionStorage); } catch { return false; } },
};

export function ReviewPromptMoments() {
  const askOnSession = useReviewPrompt(APP_SESSION_REVIEW);
  const askOnWatchAdd = useReviewPrompt(WATCH_ADD_MOMENT);
  const askOnAiLine = useReviewPrompt(AI_LINE_REVIEW);

  useEffect(() => {
    const mark = (e?: Event) => {
      try {
        // 브라우저가 스스로 내는 무해한 «ResizeObserver loop» 경고는 사용자가 본 오류가 아니다 — 세지 않는다(11/11)
        if (isBenignWindowError((e as ErrorEvent | undefined)?.message)) return;
        markRatingError(sessionStorage);
      } catch { /* storage unavailable */ }
    };
    window.addEventListener('error', mark);
    window.addEventListener('unhandledrejection', mark);
    return () => { window.removeEventListener('error', mark); window.removeEventListener('unhandledrejection', mark); };
  }, []);

  // ★11/20 계측 — 네이티브 기기마다 ET 하루 1회 «InAppReview 플러그인이 바이너리에 있나»(rv_cap · rv_yes/rv_no, 식별자 없음 · lib/app/reviewBeacon)
  useEffect(() => { reportReviewCapability(window); }, []);

  // ① 마운트마다 부르되 «세션당 1회»는 runSessionMoment 의 표식이 지킨다(언어 전환 재마운트·StrictMode 두 번 실행 포함)
  useEffect(() => {
    runSessionMoment(window, askOnSession);
  }, [askOnSession]);

  // ①-2 화면을 옮길 때 떠난 화면의 체류를 본다. 읽고 하단 탭 화면으로 옮긴 순간이 «사용일·실행 횟수» 요청 자리다.
  const pathname = usePathname();
  const screen = useRef<{ path: string | null; at: number }>({ path: null, at: 0 });
  useEffect(() => {
    const left = screen.current;
    if (left.path === pathname) return;
    screen.current = { path: pathname, at: Date.now() };
    try {
      if (left.path) noteScreenLeft(sessionStorage, left.path, Date.now() - left.at);
      if (left.path && isTabScreen(pathname) && hasReadValue(sessionStorage)) maybePromptReview();
    } catch { /* storage unavailable */ }
  }, [pathname]);

  // ④ PRO 결제·체험 성공 — 표식이 남아 있으면 «세션 시작»에도(첫 실행에 성공한 사람의 다음 실행) 한 번 시도한다.
  //   ①의 세션 카운트가 먼저 돌아야 «첫 실행 아님»을 바르게 읽는다 → 이 effect 는 ① 뒤에 둔다(effect 는 선언 순서대로 돈다).
  //   promptRatingMoment 가 네이티브 판정·하루 1회·순간 완료·시도 상한·광고/모달 겹침을 그대로 본다.
  useEffect(() => {
    let cancel: () => void = () => {};
    const eligible = () => {
      try { return proMomentEligible(localStorage, sessionStorage, Date.now(), window.location.pathname); } catch { return false; }
    };
    let stopWait: () => void = () => {};
    // ★12/24 앱을 켤 때 뜨는 안내 시트에 막히면 그 시트가 닫힌 뒤 같은 실행에서 다시 잡는다(예전: 다음 실행까지 미뤄져 14일이 지나기 쉬웠다)
    const tryAsk = () => { cancel(); cancel = promptRatingMoment(RATING_MOMENT_PRO, PRO_MOMENT_DELAY_MS, eligible, { retryOnModal: true }); };
    // 결제 성공 이벤트는 페이월·시트가 열린 채로 온다 → 모달이 닫힌 뒤에 예약한다(관문 11111214 ②)
    const onActivated = () => { stopWait(); stopWait = whenNoModal(window, document, tryAsk); };
    tryAsk();
    window.addEventListener(PRO_ACTIVATED_EVENT, onActivated);
    return () => { window.removeEventListener(PRO_ACTIVATED_EVENT, onActivated); stopWait(); cancel(); };
  }, []);

  // ② 담기 성공 이벤트 구독 — 네이티브가 아니면 걸지 않는다
  useEffect(() => subscribeWatchAddMoment(window, askOnWatchAdd), [askOnWatchAdd]);

  // ③ ✦AI 한 줄 열람 이벤트 구독 — 네이티브가 아니면 걸지 않는다
  useEffect(() => subscribeAiLineMoment(window, askOnAiLine), [askOnAiLine]);

  return null;
}
