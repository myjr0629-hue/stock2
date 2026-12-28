// ============================================================================
// 스토어 평점 요청 «순간» 두 곳 — 앱 세션 횟수 · 내 종목 담기 성공 (대표 10/7 10시)
// ----------------------------------------------------------------------------
// 요청 자체는 src/hooks/useReviewPrompt.ts 가 한다(OS 제공 시트만 · 가이드라인 5.6.1 · 이 파일은 그 훅을
// «그대로» 쓴다). 여기는 «언제 부르는가»만 정한다 — React 를 가져오지 않아 node 시험에서 그대로 돈다.
//
// 왜 두 곳을 더했나(10/7 실측): 평점 수 미국 2 · 한국 4 · 일본 0. 평점 수는 스토어 검색 순위·전환율의 입력값인데
//   앱 안의 요청 순간이 Intel 열람(2·7번째)과 하트 담기(3·12번째, 9/30)뿐이라 대부분의 사용자는 한 번도 못 받는다.
//
//   ① 앱 세션  signum.appSessions  — 웹뷰 세션당 1회 «세기만»(12/23 부터 요청하지 않는다 — 아래 VALUE_READ)
//   ② 담기 성공 signum.watchAdds    [2]      — 담기 성공 «뒤» · 토스트(2.5초)가 사라진 뒤(3초)
//   ③ ✦AI 한 줄 열람 signum.aiLineTaps [2]    — ✦AI 한 줄(오늘 볼 것 전체 페이지·내 종목 행)을 눌러 종목 화면으로 간 2번째 순간 · 3.5초 뒤 (10/13)
//      근거: ✦AI 해설은 이 앱이 «가치를 준 순간»이다 — 한 번 눌러 보고 다시 누른 사람은 쓸모를 본 사람이다. 평점 수는 미국 2·한국 5·일본 0(10/13 애플 lookup).
//      ①은 3번째 켬까지 기다려야 하고 ②는 담는 사람만 닿는다 — ③은 «담지 않고 보기만 하는» 사람에게도 가치 순간에 요청이 간다.
//      OS 가 365일 3회로 거르므로 ①②③이 겹쳐도 해가 없다(훅 머리말). 화면 문구·라벨은 건드리지 않는다.
//
// 담기 쪽은 «한 곳»에서 센다: 담는 경로가 일곱(하트·검색 Enter·검색 행·길게 누르기·대시 칩·빈 목록 칩·
//   PRO 직후 자동 담기)인데 모두 starActions.addStar 로 모인다 → addStar 성공 끝에서 이벤트 한 번을 쏘고
//   (announceWatchlistAdded), 앱 레이아웃에 한 번 마운트된 ReviewPromptMoments 가 받아 훅을 부른다.
//   (예전엔 StarButton 안에 signum.wlAdds [3,12] 가 있었다 — 하트 버튼 한 경로만 셌고, 이걸 남기면 2번째에 이어
//    3번째 담기에서 또 요청이 가므로 이 공용 지점으로 흡수했다.)
//
// 세지 않는 담기:
//   · src === 'restore' — 한도 시트에서 PRO 가 된 직후의 «자동 담기». 결제 흐름의 일부라 성공 순간이 아니다.
//   · 저장 실패 경고가 뜬 담기(사생활 모드·용량 초과) — 성공이 아니다(addStar 가 이벤트를 쏘지 않는다).
//
// 광고·시스템 팝업과 겹치지 않는 근거(10/7 코드 확인):
//   · 앱 오픈 광고는 없다(src/services/adManager.ts — 배너·전면·보상형뿐).
//   · 전면 광고의 활성 호출처는 둘 — Intel 섹터 열람 3회마다 · 하단 탭 전환 5회마다 — 모두 adManager.maybeShowInterstitial 을
//     거치고, 거기에 «시작 후 60초 유예 · 3분 간격 · 세션 3회 상한»이 걸려 있다 → 시작 2.5초 뒤의 세션 요청과는 겹칠 수 없다.
//     (보상형은 «광고 보고 열기» 버튼을 누를 때만 · components/native/ValueWall 은 어디서도 쓰이지 않는다.)
//   · 훅 주석의 «3의 배수 회피»는 Intel 전면 광고와 같은 카운터를 쓰는 «열람 횟수»(signum.reportOpens)에만 해당한다 —
//     세션·담기 카운터는 광고 카운터와 무관하다.
//   · 시작 시점 시스템 팝업은 모두 «처음 한 번» 계열이다: ATT(iOS 미결정일 때만) · UMP 동의(EEA·미응답일 때만) ·
//     푸시 권한(온보딩 끝에서 한 번). 온보딩(약관 동의)을 3번째 세션까지 끝내지 않은 극히 드문 경우엔 그 위로 요청이 갈 수 있다 —
//     OS 가 365일 3회로 거르는 범위로 두었다(세션 카운트를 «온보딩 끝난 뒤»로 미루면 모든 사용자의 3번째가 4번째로 밀린다).
//
// 웹(비네이티브)은 완전 무동작: 훅이 isNativePlatform 으로 막는 것에 더해, 여기서도 네이티브가 아니면
//   sessionStorage 표식도 쓰지 않고 이벤트 구독도 걸지 않는다.
// ============================================================================

export interface ReviewMomentConfig {
  /** 누적 횟수를 담는 localStorage 키(훅이 쓴다) */
  storageKey: string;
  /** 시트를 «요청»할 누적 횟수 */
  milestones: number[];
  /** 순간 직후 얼마나 기다렸다 물어볼지(ms) */
  delayMs: number;
  /** ★11/20 시작 시트·페이월에 막히면 시트가 닫힌 뒤 같은 실행에서 한 번 더(hooks/useReviewPrompt attemptReview) */
  retryOnModal?: boolean;
}

// ⚠️ 모듈 상수로 둔다 — 훅의 useCallback 의존성이 milestones 배열 «참조»라, 렌더마다 새 배열이면 콜백이 매번 바뀐다.
/** ① 앱 세션 횟수 */
// ★12/23 여기서는 «세기만» 한다(다른 순간들이 이 횟수를 «첫 실행이 아니다»의 근거로 읽는다). 요청은 아래 VALUE_READ 뒤에 capacitorBridge 가 한다.
export const APP_SESSION_REVIEW: ReviewMomentConfig = { storageKey: 'signum.appSessions', milestones: [], delayMs: 2500, retryOnModal: true };
// ★12/24 담기는 거의 다 검색 시트(aria-modal) 안에서 일어나 요청이 늘 막혔다 → 시트를 닫은 뒤 다시 잡는다. 첫 실행이면 묻지 않는다(ReviewPromptMoments).
/** ② 내 종목 담기 성공 — 2번째 담기. 담기 토스트(2.5초)가 사라진 뒤(3초)에 뜬다(토스트의 «보기»를 가리지 않게). */
export const WATCH_ADD_REVIEW: ReviewMomentConfig = { storageKey: 'signum.watchAdds', milestones: [2], delayMs: 3000, retryOnModal: true };

/** ③ ✦AI 한 줄을 눌러 종목 화면으로 간 2번째 — 종목 화면이 뜬 뒤(3.5초)에 시트. 누른 직후 화면 전환이 끝나도록 담기보다 조금 길게. */
export const AI_LINE_REVIEW: ReviewMomentConfig = { storageKey: 'signum.aiLineTaps', milestones: [2], delayMs: 3500 };

/** 이 웹뷰 세션에서 이미 셌다는 표식(sessionStorage) */
export const APP_SESSION_MARK_KEY = 'signum.appSessionCounted';

/** «담기 성공» 이벤트 — 빼기(sg:watchlist-removed)와 같은 이름 규칙 */
export const WATCHLIST_ADDED_EVENT = 'sg:watchlist-added';

/** «✦AI 한 줄을 눌러 종목 화면으로 갔다» 이벤트(오늘 볼 것 전체 페이지·내 종목 행). 카드 → 전체보기는 집계하지 않는다. */
export const AI_LINE_OPENED_EVENT = 'sg:ai-line-opened';

type StoreLike = Pick<Storage, 'getItem' | 'setItem'>;

// ── ★12/23 «읽고 돌아온 뒤»에만 묻는다 ────────────────────────────────────────────────
// 왜: 요청 대부분이 앱을 켠 직후(아무것도 보기 전)에 나갔다. OS 는 한 사람에게 1년에 세 번까지만 보여 주므로 그 기회를 가장 나쁜 때 썼다.
// 무엇: 종목·분석 화면을 15초 넘게 본 뒤 하단 탭 화면으로 옮긴 순간. 이번 실행에 그런 순간이 없으면 묻지 않고 다음 실행으로 넘긴다(기회 소비 없음).
// ★12/28 대시보드로 돌아올 때만 받았더니 요청이 거의 나가지 않았다 → 하단 탭 다섯 화면 모두로 넓혔다.
export const VALUE_READ_KEY = 'signum.review.valueRead';
export const VALUE_READ_MS = 15_000;
const VALUE_SCREEN = /\/app-view\/(?:cmd|flow|intel|guardian|earnings|today)(?:\/|$)/;
const TAB_SCREEN = /\/app-view\/(?:dash|guardian|cmd|flow|intel)(?:\/|$)/;
export const isTabScreen = (path: string | null | undefined): boolean => TAB_SCREEN.test(path ?? '');

/** 떠나는 화면이 가치 화면이고 충분히 봤으면 이번 실행에 표식을 남긴다 */
export function noteScreenLeft(store: StoreLike | null | undefined, path: string | null | undefined, dwellMs: number): boolean {
  if (!VALUE_SCREEN.test(path ?? '') || !(dwellMs >= VALUE_READ_MS)) return false;
  try { store?.setItem(VALUE_READ_KEY, '1'); return !!store; } catch { return false; }
}
export function hasReadValue(store: StoreLike | null | undefined): boolean {
  try { return store?.getItem(VALUE_READ_KEY) === '1'; } catch { return false; }
}

/** window 에서 이 파일이 만지는 부분만 — 시험에서 가짜를 꽂는다(진짜 window 는 그대로 넘기면 된다) */
export interface MomentsWindow {
  Capacitor?: { isNativePlatform?: () => boolean };
  /** 읽는 것만으로 던질 수 있다(차단된 환경) */
  sessionStorage?: StoreLike;
  addEventListener?: (type: string, listener: (e: Event) => void) => void;
  removeEventListener?: (type: string, listener: (e: Event) => void) => void;
}

export interface WatchlistAddedDetail {
  t?: string;
  src?: string;
}

/** 네이티브 앱(Capacitor 셸) 안인가 — 훅과 같은 판정 */
export function isNativeApp(win: MomentsWindow | null | undefined): boolean {
  try { return !!win?.Capacitor?.isNativePlatform?.(); } catch { return false; }
}

/**
 * 이 웹뷰 세션에서 «처음»이면 표식을 남기고 true. 이미 셌거나 저장소를 못 쓰면 false.
 * 못 쓸 때 세지 않는 이유: 표식을 못 남기면 «세션당 1회»를 보장할 수 없어 마운트(언어 전환 재마운트 등)마다
 * 세게 된다 = 요청이 앞당겨진다. 요청이 늦는 쪽이 앞서는 쪽보다 안전하다.
 */
export function markAppSessionOnce(store: StoreLike | null | undefined): boolean {
  try {
    if (!store) return false;
    if (store.getItem(APP_SESSION_MARK_KEY) === '1') return false;
    store.setItem(APP_SESSION_MARK_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/**
 * ① 앱 세션 한 번을 센다 — 네이티브이고 이 세션에서 처음일 때만 ask()(= 훅 콜백, 누적+1 → 마일스톤이면 시트 요청).
 * 센 경우 true.
 */
export function runSessionMoment(win: MomentsWindow | null | undefined, ask: () => void): boolean {
  if (!isNativeApp(win)) return false;
  let store: StoreLike | null = null;
  try { store = win?.sessionStorage ?? null; } catch { store = null; }   // 접근 실패 — 조용히 세지 않는다
  if (!markAppSessionOnce(store)) return false;
  try { ask(); } catch { /* 평점 요청이 앱을 막으면 안 된다 */ }
  return true;
}

/** 이 «담기»를 성공 순간으로 셀 것인가 — 사용자가 직접 담은 것만(PRO 직후 자동 담기 'restore' 제외) */
export function countsAsWatchAdd(detail: WatchlistAddedDetail | null | undefined): boolean {
  return detail?.src !== 'restore';
}

/**
 * ② 담기 성공 이벤트를 받아 ask() 를 부른다. 해제 함수를 돌려준다.
 * 네이티브가 아니면 구독 자체를 걸지 않는다.
 */
export function subscribeWatchAddMoment(win: MomentsWindow | null | undefined, ask: () => void): () => void {
  if (!win || !isNativeApp(win) || typeof win.addEventListener !== 'function') return () => {};
  const onAdded = (e: Event) => {
    try {
      if (countsAsWatchAdd((e as CustomEvent<WatchlistAddedDetail>).detail)) ask();
    } catch { /* 평점 요청이 담기를 막으면 안 된다 */ }
  };
  win.addEventListener(WATCHLIST_ADDED_EVENT, onAdded);
  return () => { try { win.removeEventListener?.(WATCHLIST_ADDED_EVENT, onAdded); } catch { /* noop */ } };
}

/**
 * starActions.addStar 가 «담기 성공» 끝에서 부른다. 구독자가 없어도(웹·앱 레이아웃 밖) 아무 일도 없다.
 * 던지지 않는다 — 평점 쪽 사정이 담기를 깨뜨리면 안 된다.
 */
export function announceWatchlistAdded(detail: WatchlistAddedDetail): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(WATCHLIST_ADDED_EVENT, { detail }));
  } catch { /* 오래된 웹뷰 */ }
}

/**
 * ③ ✦AI 한 줄 열람 이벤트를 받아 ask() 를 부른다. 해제 함수를 돌려준다. 네이티브가 아니면 구독 자체를 걸지 않는다.
 */
export function subscribeAiLineMoment(win: MomentsWindow | null | undefined, ask: () => void): () => void {
  if (!win || !isNativeApp(win) || typeof win.addEventListener !== 'function') return () => {};
  const onOpened = () => {
    try { ask(); } catch { /* 평점 요청이 종목 화면 이동을 막으면 안 된다 */ }
  };
  win.addEventListener(AI_LINE_OPENED_EVENT, onOpened);
  return () => { try { win.removeEventListener?.(AI_LINE_OPENED_EVENT, onOpened); } catch { /* noop */ } };
}

/**
 * ✦AI 한 줄을 눌러 종목 화면으로 가는 두 곳(app-view/today·내 종목 행)이 «누른 직후» 부른다.
 * 구독자가 없어도(웹·앱 레이아웃 밖) 아무 일도 없다. 던지지 않는다 — 평점 쪽 사정이 이동을 깨뜨리면 안 된다.
 */
export function announceAiLineOpened(): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event(AI_LINE_OPENED_EVENT));
  } catch { /* 오래된 웹뷰 */ }
}
