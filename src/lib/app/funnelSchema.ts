// ============================================================================
// 구독 퍼널 — 닫힌 목록과 키 규칙 (순수 모듈: 클라이언트 funnel.ts · 서버 /api/funnel-hit · 시험이 같이 쓴다)
// ----------------------------------------------------------------------------
// 왜 (2026-09-30): RevenueCat 28일 신규 121 · 체험 0 · 구독 0 — 어디서 끊기는지 볼 수단이 없었다.
//   페이월이 몇 번 열렸나(어디서) → 몇 번 눌렀나 → 결제 결과(성공·취소·오류 코드) → 복원.
//
// 싣는 것: 단계 · 출처(화면) · 플랫폼 · 앱 버전 · (오류일 때) 오류 코드 — 전부 닫힌 목록.
// 싣지 않는 것: 기기 식별자·사용자 ID·IP·종목·가격·거래 ID. 서버는 «하루 합계 숫자»만 남긴다.
//   애플 개인정보 라벨: «사용 데이터 › 제품 상호작용 — 분석 — 사용자와 연결되지 않음» 선언 범위.
//   Play 데이터 보안 «앱 활동 › 앱 상호작용 — 분석 — 공유 안 함»은 2026-10-14 선언·심사 제출 → 안드로이드 앱도 보낸다(funnelBeacon.ts FUNNEL_SEND_ANDROID).
// ============================================================================

export const VIEW_SCREENS = ['dash', 'earnings', 'flow', 'intel', 'guardian', 'heatmap', 'rankings', 'lenses', 'movers', 'cmd'] as const;
export type ViewScreen = typeof VIEW_SCREENS[number];

export const PLAY_RETRY_STAGES = ['retry_show', 'play_cancel_reason', 'retry_cta', 'retry_ok', 'retry_cancel'] as const;
export type PlayRetryStage = typeof PLAY_RETRY_STAGES[number];
export type PlayCancelReason = 'payment' | 'price' | 'more' | 'other';
// ProPaywall에서 일반 플랜으로 7일 체험을 제시하는 관문 밖 출처. FUNNEL_SRCS 순서.
export const PLAY_RETRY_MORE_SRCS = [
  'settings', 'value_wall', 'ad_modal', 'dash_gate', 'wl_paywall', 'gate_first', 'ad_nofill', 'trial_announce', 'daily_open',
] as const satisfies readonly FunnelSrc[];
export function isMorePlayRetrySource(src: FunnelSrc) {
  return PLAY_RETRY_MORE_SRCS.some(s => s === src);
}
export function isPlayRetrySource(src: FunnelSrc) {
  return src === 'hard_gate' || src === 'hard_gate_all' || src === 'hard_gate_onestock' || src === 'first_run' ||
    src === 'day0' || src === 'reverse24' || src === 'reoffer' || isMorePlayRetrySource(src);
}
export function isPlayRetryStage(stage: FunnelStage): stage is PlayRetryStage {
  return PLAY_RETRY_STAGES.some(s => s === stage);
}
export function validPlayRetry(stage: PlayRetryStage, src: FunnelSrc, platform: FunnelPlatform, reason: unknown) {
  if (platform !== 'android' || !isPlayRetrySource(src)) return false;
  if (stage === 'retry_show') return reason == null;
  return reason === 'payment' || reason === 'price' || (stage === 'play_cancel_reason' && (reason === 'more' || reason === 'other'));
}

export const FUNNEL_STAGES = [
  's1_offer_reach',
  'native_open', 'play_trial', 'reverse24_assign', 'reverse24_start',
  'return2_enrolled', 'return2_open_72h',
  'onestock_card_shown', 'onestock_open', 'onestock_gate',
  'onestock_why',  // ★12/6 종목 1개 무료 진단(실행당 한 번씩): os_target 대상 · os_switch_off 스위치 꺼짐(라우트가 저장소 실패도 꺼짐으로 답함) · os_switch_fail 스위치 HTTP 실패·무응답 · os_tier 웹 권한·판정 불가 · os_session 무료 종목 준비됨 · os_fallback 준비 단계 판정 실패·시간 초과(첫 종목 열 때 표식 쓰기 실패는 미포함) · os_skip PRO·결제 중 · os_adpass 광고 하루 이용 중 · os_pub 세션 연결(세션당 1 · 카드 표시 전 단계, 실제 표시는 onestock_card_shown) · os_nocard 카드 후보 없음(콜드 스타트당 1 · HTTP 실패 제외, 원천 실패로 null 인 경우 포함) · os_card_seen 카드 면적 50% 이상 1초 보임(12/8 · 콜드 스타트당 1) · os_card_tap 카드 누름(12/8 · 콜드 스타트당 1)
  'prepaid_shown', 'prepaid_tap', 'prepaid_success', 'prepaid_cancel', 'prepaid_pending', 'prepaid_error', 'prepaid_pending_ent', 'prepaid_hidden_mismatch', 'prepaid_skip', 'cancel_country',
  ...PLAY_RETRY_STAGES,
  'shock_card_shown', 'shock_card_expand', 'shock_card_paywall',
  'why_dash', 'why_hero', 'why_list', 'why_first',   // 12/22 «왜 움직였나» 글이 보임(실행당 자리·종목별 1회)
  'whyb_seen', 'whyb_next', 'whyb_open', 'whyb_add', 'whyb_share',   // 12/24 첫 화면 «왜 움직였나» 카드: 화면에 보임(실행당 1회) · 다른 종목으로 넘김(실행당 1회) · 종목 화면으로 · 담기 · 공유 — 출처 dash
  'year_mine', 'year_pick', 'year_make', 'year_add', 'year_share', 'year_stock',   // 12/30 앱 2026년 성적표(app-view/year): 담은 종목으로 열림 · 고르기로 열림 · 성적표 보기 · 담기 · 공유 · 종목 화면으로 — 출처 app
  'widget_tip_show', 'widget_tip_open', 'widget_open',   // 1/1 홈 화면 위젯: 안내 한 줄 보임(실행당 1회) · 추가 방법 열기 · 위젯을 눌러 앱 열림 · 출처 app
  'avgcalc_open',  // 내 종목 평단가 계산기 열림 · 출처 app
  'open',          // 페이월(또는 «내 종목» 판매 시트)이 열렸다
  'cta',           // 구매 버튼을 눌렀다
  'close', // day0에서 직접 닫음(플랜 선택 등 첫 동작 이후도 포함)
  'cta_seen', 'cta_below', 'cta_scrolled', 'first_act',
  'gate_value_shown',
  'hg_offer_at_open',
  'trial_default_annual', 'trial_default_monthly', 'trial_cta_annual', 'trial_cta_monthly',
  'hg_ios_trial', 'hg_ios_plain',   // ★12/10 iOS 관문 열림 때 7일 체험 표시 여부(계측만)
  'hg_annual_trial', 'hg_annual_price', 'hg_monthly_trial', 'hg_monthly_price',
  'hg_cancel_lt2', 'hg_cancel_2to10', 'hg_cancel_gt10',
  'hg_adpass_show', 'hg_adpass_start', 'hg_adpass_ad', 'hg_adpass_ok', 'hg_adpass_fail', 'hg_trial_start', 'hg_adpass_cap',
  'trial_start_route', // 스토어 체험 확인 직후 내 종목 도달 여부
  'trial_start_drop',  // 체험 권한은 왔는데 위에서 세지 않은 까닭(구매당 1회 · 닫힌 값) — 출처 tsd_*
  'hg_all_check', 'hg_all_skip', 'hg_all_diag',
  'hg_cta_ready', 'hg_cta_disabled', 'hg_cta_clipped', 'hg_cta_covered',
  'gate_ask_show', 'gate_ask_pick', // 기존 관문의 «왜 아직인지» 질문: 첫 답까지 보임(출처 hard_gate_all) · 고른 이유(출처 ga_*)
  'buy_ok', 'buy_cancel', 'buy_err',            // 결제 결과
  'restore_ok', 'restore_none', 'restore_err',  // 복원 결과(none = 복원할 구매 없음)
  'code_open', 'code_cta', 'code_pro',          // 🎟 쿠폰 코드 입력을 열었다 · (안드) 안내 시트의 [계속] = 구독 결제 창 열기(2026-10-06, lib/app/couponGuide.ts)
                                                //   · 코드 흐름 뒤 PRO 확인(2026-10-05, lib/app/redeem.ts). 결제 결과는 다른 결제와 같이 buy_* 로 센다
  'push_open',     // 푸시 알림을 눌러 앱이 열렸다(2026-10-12, app-view/layout.tsx) — 출처 push_morning·push_closing
  'view',
  'active',        // 앱 활성 — 기기마다 ET 하루 1회(기기에서 날짜로 중복을 거른다 — 식별자 없음, 2026-10-12) — 출처 app
  'ai_seen', 'ai_tap',                          // «내 종목» AI 한 줄(2026-10-12): 줄이 보였다(앱 실행당 종목마다 한 번) · 줄이 보이는 행을 눌러 종목 화면으로 갔다 — 출처 'wl_ai' · 대시보드 «오늘 볼 것»: 카드가 보였다(앱 실행당 한 번) · 항목을 눌러 전체보기로 갔다 — 출처 'today_picks'
  // 첫 실행 «가치 먼저»(2026-10-12, lib/app/firstRunValue.ts) — 출처 = 어느 단계(onb_*). 하루 합계만, 식별자·종목 없음
  'onb_show',      // 단계 화면이 보였다(실행당 단계마다 한 번) — 출처 onb_legal·onb_value·onb_notif·onb_oldalert
  'onb_done',      // 단계를 마쳤다([계속]·[담고 계속]·[알림 받기]·옛 [시작하기]) — 같은 출처
  'onb_skip',      // 건너뛰었다(가치 단계 [건너뛰기]·알림 단계 [나중에]) — onb_value·onb_notif
  'onb_pick',      // 가치 단계에서 고른 종목 수 — 출처 onb_n1·onb_n2·onb_n3 (종목 이름은 싣지 않는다) · 기본 선택 onb_dflt(골라 둔 채 시작)·onb_dkeep(그대로 담음)·onb_dedit(바꿔 담음)
  'onb_perm',      // 알림 권한 창의 결과(네이티브) — 출처 onb_allow·onb_deny
  'onb_card',      // 이 단계를 떠날 때(담고 계속·건너뛰기), 한 번이라도 고른 종목마다 — 출처 onb_ai(떠날 때까지 AI 한 줄이 «한 번이라도» 떴다)·onb_noai(끝내 안 떴다)·onb_earn(실적 14일 안 줄이 떴다 — 옵션 반영 변동폭 포함, 값이 있으면)
  'onb_nudge',     // ★11/17 법적 고지에서 동의 전 회색 [계속]을 눌렀다(실행당 한 번) → 동의 체크 줄로 굴림·깜빡임(lib/app/legalNudge) — 출처 onb_legal
  'onb_pin',       // ★11/19 법적 고지에서 진짜 동의 체크 줄이 화면 밖이라 [계속] 바로 위에 고정 체크 줄을 띄웠다(실행당 한 번 · lib/app/legalNudge legalPinNext) — 출처 onb_legal
  'onb_tap', 'onb_check', 'onb_hide', // ★11/20 법적 고지 진단(lib/app/legalDiag · 실행당 한 번 · 출처 onb_legal): 화면을 한 번이라도 만졌다 · 동의 체크를 켰다 · 마치기 전에 앱이 뒤로 갔다
  'onb_back',      // ★11/22 안드 첫 실행 화면에서 뒤로 가기(버튼·제스처)를 눌렀다 — 앱을 닫지 않고 화면에 알림(2초 안 두 번째면 앱 내림 · lib/app/onbBack · 실행당 한 번) — 출처 = 그 단계(onb_legal·onb_value·onb_notif)
  'trial_notice_show', 'trial_notice_manage', 'trial_notice_snooze', // 체험 종료 안내 표시·관리 탭·7일 숨김. 동의 완료/유료 전환이 아님
  'cancel_reason:show', 'cancel_reason:skip', 'cancel_reason:price', 'cancel_reason:not_used', 'cancel_reason:missing_feature', 'cancel_reason:other_app', 'cancel_reason:other',
  'price_offer_shown', 'price_offer_tap', 'price_offer_success', 'price_offer_cancel', 'price_offer_error', 'price_offer_skip',
  'paid_off_show', 'paid_off_manage', 'paid_off_renew_on',
  'annual_sw_show', 'annual_sw_manage', // 2026-12-26 아이폰 유료 월간 → 연간 안내(출처 paid_renewoff)
  'bill_fix_show', 'bill_fix_manage', // 2026-12-29 결제 실패 유예 중 결제 수단 안내(출처 paid_renewoff)
  'trial_off_show', 'trial_off_manage', 'trial_off_close', 'trial_off_expired', // 갱신 끈 체험 안내의 익명 합계
  'trial_off_plans', // ★11/11 체험 종료 안내의 «PRO 요금제 보기»(페이월 열림·구매는 출처 trial_off 의 open·cta·buy_* 로 센다)
  'trial_push_shown', 'trial_push_accept', 'trial_push_os_granted', 'trial_push_os_denied', 'trial_push_dismiss', // ★11/18 체험자 알림 다시 묻기(lib/app/trialPushOptIn): 시트 보임 · [알림 켜기] · OS 허용 · OS 거절 · [나중에] — 출처 tpush_ai·tpush_day1
  'fr_judge',      // ★11/20 첫 실행 체험 페이월 판정(lib/app/firstRunPaywall · 실행당 한 번씩): 출처 fr_try = 판정 시작 · fr_late = 재시도·늦게 보임 · 그 밖의 fr_* = 안 보인 이유(페이월이 보이면 open/first_run 으로 센다)
  'reward_ok',     // ★11/20 광고 잠금해제(1시간 · 11/20 오후부터 누른 잠금 하나만 — lib/app/adUnlockScope)가 주어졌다(ValueWall useAdUnlockGate) — 출처 value_wall = 보상형 광고 끝까지 봄 · ad_modal = 광고 없을 때 30초 대체 창 · rw_more = 위 둘 중 다른 잠금이 이미 열린 채 또 열었다(같은 해제에 덧붙여 한 번 더)
  'rv_cap', 'rv_ask', 'rv_block', 'rv_why', // ★11/20 스토어 평점 요청(lib/app/reviewBeacon — 구매 퍼널 아님): 플러그인 있나(기기당 ET 하루 1회, rv_yes·rv_no) · OS 평점 API 실제 요청 · 순간이 왔지만 못 부름(출처 = 순간 rv_day…rv_pro) · 못 부른 이유(rv_modal…rv_noplug)
  'wb_why',        // ★11/26 웜 블프 카드 준비(loadWarm · iOS · 운영만) 결과 — 출처 wb_try = 준비 시작 · wb_ok = 카드 준비됨 · 그 밖의 wb_* = 안 된 이유(스위치·고객 정보·대상 조건·가격·요금제 탭 3.5초 초과)
  'promo_ask_show', 'promo_ask_yes', 'promo_ask_no', // ★11/27 혜택·할인 알림(광고성 푸시) 동의 한 번 묻기(lib/app/promoAsk): 카드 보임 · [받기](저장됨) · [괜찮아요]·닫기 — 출처 pa_{ko|en|ja}(첫 번째)·pa2_{ko|en|ja}(30일 뒤 다시)
  'tk_use',        // ★11/27 갱신 끈 체험 안내(D-3·블프 이어가기)가 보일 때 그 기기의 체험 중 사용일 묶음(활성화 판독 — 하루 합계만) — 출처 tk_u0(0~1일)·tk_u2(2~4일)·tk_u5(5일+)
  'rw_then',       // ★11/20 해제 뒤 24시간 안에 이 기기에서 처음 일어난 페이월 열림·구매 버튼·결제 성공(기기 안에서만 잇고 서버엔 하루 합계만) — 출처 rw_open·rw_cta·rw_buy
] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export const NEWBIE_RANK_SRCS = ['push_newbie_d1_d1r2', 'push_newbie_d1_d1r3', 'push_newbie_d1_d1r4'] as const;
// ★12/20 신규 D+2 푸시 탭(lib/push/runNewbieD2) — 내용 종류별(실적 예상폭·종목 요약·장마감 리포트). 합계는 push_newbie_d2, 탭 뒤 관문 열림·체험 시작도 push_newbie_d2 로 잇는다.
export const NEWBIE_D2_SRCS = ['push_newbie_d2_earn', 'push_newbie_d2_move', 'push_newbie_d2_close'] as const;
const CODE_PURCHASE_SRCS = [
  'hard_gate_code', 'hard_gate_all_code', 'hard_gate_onestock_code', 'first_run_code', 'day0_code', 'reoffer_code', 'reverse24_code',
  'gate_first_code', 'ad_nofill_code', 'dash_gate_code', 'value_wall_code', 'trial_expired_code',
  'settings_code', 'wl_limit_code', 'wl_upsell_code', 'wl_paywall_code', 'daily_open_code', 'trial_announce_code', 'coupon_code',
] as const;
export const S1_OUTCOMES = ['s1_shown', 's1_pro', 's1_pending', 's1_noiap', 's1_status', 's1_nooffer', 's1_no_trial', 's1_timeout', 's1_error', 's1_adpass'] as const;
export type S1Outcome = typeof S1_OUTCOMES[number];
export const TRIAL_ROUTES = ['trial_watchlist', 'trial_other', 'trial_already'] as const;
export const TRIAL_DROPS = ['tsd_own_unknown', 'tsd_own_shared', 'tsd_sandbox', 'tsd_product', 'tsd_time', 'tsd_store', 'tsd_pass_unknown'] as const; // 마지막 = 제외 아님: Play 소유 구분이 PURCHASED 가 아닌 채로 센 체험
export const EXISTING_GATE_DIAGNOSTICS = [
  'hg_same_fg', 'hg_rd_open', 'hg_rd_pro', 'hg_rd_busy', 'hg_rd_ad', 'hg_rd_off',
  'hg_rd_leave', 'hg_rd_doc', 'hg_rd_replaced', 'hg_rd_recheck', 'hg_rd_unmount',
] as const;
export type ExistingGateDiagnostic = typeof EXISTING_GATE_DIAGNOSTICS[number];
export const GATE_ASK_REASONS = ['ga_more', 'ga_renew', 'ga_price', 'ga_value', 'ga_code'] as const;
export type GateAskReason = typeof GATE_ASK_REASONS[number];
export const FUNNEL_SRCS = [
  's1_start', ...S1_OUTCOMES,
  ...TRIAL_ROUTES, ...TRIAL_DROPS,
  'settings',    // 설정 › SIGNUM Pro
  'value_wall',  // 프리미엄 데이터 가치 벽의 «광고 없이 보기»
  'ad_modal',    // 보상형 광고 창의 «매번 기다리지 않으려면»
  'dash_gate',   // 대시보드 게이트의 광고 제거
  'wl_limit',    // «내 종목» 한도 시트(무료 5개)
  'wl_upsell',   // «내 종목» PRO·알림 안내 시트
  'wl_paywall',  // «내 종목» 시트가 연 페이월(스토어 가격을 못 받았을 때)
  'preview',     // 프리뷰 배포의 페이월 확인 화면
  'other',
  'push_newbie_d1', ...NEWBIE_RANK_SRCS, 'push_newbie_d2', ...NEWBIE_D2_SRCS,
  'push_morning', 'push_morning_mine', 'push_morning_control', 'push_morning_pop', 'push_morning_popctl', 'push_closing', 'push_closing_why', 'push_closing_control', 'push_weekly', 'push_night', 'push_year', 'push_event', 'push_earn',   // 푸시 탭(push_open)의 종류 (2026-10-12)
  'push_sig_wall', 'push_sig_pain', 'push_sig_dark', 'push_sig_oi', 'push_sig_earn', 'push_sig_why', 'push_sig_price',   // push_sig_price = PRO 가격 레벨 알림(2026-11-12) · «내 종목 이상 신호» 푸시 탭(push_open)의 종류 — 콜월·풋플로어·감마플립 / 맥스페인 / 다크풀 / 미결제약정 / 실적 D-1 (2026-10-13). 발송은 서버가 센다(push:stats:signal:{ET날짜})
  ...VIEW_SCREENS,
  'app',                            // 앱 활성(active) (2026-10-12)
  'wl_ai',                          // «내 종목» AI 한 줄(ai_seen·ai_tap 전용 — 구매 출처로 쓰지 않는다, 2026-10-12)
  'today_picks',                    // 대시보드 «✦ AI 오늘 볼 것» 카드(ai_seen·ai_tap 전용 — 구매 출처로 쓰지 않는다, 2026-10-13)
  'today_page',                     // «오늘 볼 것» 전체 페이지(app-view/today — ai_seen = 페이지가 열렸다 · ai_tap = 항목을 눌러 종목 화면으로 갔다, 2026-10-13)
  'news_page',                      // 뉴스 펄스 «전체 보기» 페이지(app-view/guardian/news — ai_seen = 페이지가 열렸다 = 카드의 «전체 보기»를 눌렀다, 구매 출처로 쓰지 않는다, 2026-10-13). ai_tap 은 «✦AI 한 줄 → 종목 화면»(평점 순간 ③)이라 쓰지 않는다
  // 첫 실행(onb_* 단계 전용 — 구매 출처로 쓰지 않는다, 2026-10-12)
  'onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert',   // 단계: 법적 고지 · 가치(종목 고르기) · 알림 · 옛 흐름의 2/2 알림 단계(끄기 스위치 onb2:off 일 때)
  'onb_n1', 'onb_n2', 'onb_n3',                            // 고른 종목 수
  'onb_loud', 'onb_loudno',                              // 조용히 배달이던 iOS 기기가 앱에서 알림을 켜며 뜬 허용 창의 결과(12/31)
  'onb_allow', 'onb_deny', 'onb_quiet',                    // 알림 권한 결과 · onb_quiet = iOS [나중에] 뒤 조용히 배달(provisional) 받음(12/19)
  'onb_ai', 'onb_noai', 'onb_earn',                        // 카드 상태
  'onb_lko', 'onb_len', 'onb_lja', 'onb_lrep',             // ★11/20 법적 고지 진단(lib/app/legalDiag): onb_show·onb_done 의 언어별 몫(ko·en·ja) · onb_show 중 이 기기가 전에도 본 노출(재실행)
  'onb_lwhy',                                             // 안드 법적 고지 위 «오늘 이 종목이 움직인 이유» 보임(2026-12-22, onb_card 전용)
  'onb_smp', 'onb_smptap',                                 // 빈 선택 자리의 예시(2026-12-22, onb_pick 전용): 오늘 크게 움직인 인기 종목의 실제 이유가 보였다 · 눌러서 골랐다
  'onb_dflt', 'onb_dkeep', 'onb_dedit',                    // 기본 선택(2026-11-13, onb_pick 전용): 실적 임박 인기 종목을 골라 둔 채 단계가 시작됐다 · 담고 계속 = 기본 그대로 · 바꿔서
  'trial_notice',                   // 대시보드 체험 종료 안내 — 식별자·국가·가격·종료일 없음
  'paid_renewoff',
  'trial_off',
  'trial_off_early',                // ★11/11 갱신 끈 직후 1회 안내(같은 시트 · 시트 단계와 그 시트가 연 페이월의 open·cta·buy_*)
  'push_trial',                     // ★11/11 체험 종료 D-2 푸시 탭(push_open 전용)
  'push_trial_d1', 'push_trial_d3', 'push_trial_d5', 'push_trial_d6', // ★11/19 체험 중 가치 알림 탭(push_open 전용 · /api/cron/trial-push · lib/push/trialValuePush) — 3일째(내 종목 AI 한 줄·AI 브리핑) · 6일째(장 마감 리포트)
  'push_comeback',                  // ★11/21 체험 만료 D+1 «다시 시작» 할인 코드 푸시 탭(push_open · 이어서 애플 적용 화면 code_open·code_pro · lib/push/comebackPush)
  'push_announce',                  // ★11/14 관리자 공지 푸시 탭(push_open 전용 · /api/admin/announce)
  'push_bf',                        // ★11/26 블프 «앱 밖» 안내 푸시 탭(push_open 전용 · /api/cron/bf-push · 이어서 블프 시트 bf_line·bf_and_line)
  'promo_on', 'promo_off',          // ★11/26 설정 › 혜택·할인 알림 켬·끔(open 전용 — 구매 출처로 쓰지 않는다 · lib/push/promoConsent)
  'pa_ko', 'pa_en', 'pa_ja', 'pa2_ko', 'pa2_en', 'pa2_ja', // ★11/27 혜택 알림 동의 한 번 묻기의 언어·회차(promo_ask_* 전용 — 구매 출처로 쓰지 않는다)
  'trial_expired',                  // ★11/11 체험 만료 뒤 첫 실행 1회 페이월(open = 보였다 · cta · buy_* · restore_*)
  'trial_expired_offer',            // ★11/12 그 페이월 안의 «월간 첫 달 할인» 카드(open = 카드가 보였다 · cta = 할인 카드로 결제 단추 · buy_* = 할인 결제 결과)
  'codeuser_week',
  'gate_exit_offer',
  'po_off', 'po_error', 'po_nosnap', 'po_notrial', 'po_period', 'po_cantbuy', 'po_state', 'po_nooffer', 'po_held', // ★12/21 해지 사유 «가격» → 첫 달 할인 못 보인 이유(price_offer_skip 전용)
  'gate_first',                     // ★11/16 하루 첫 게이트 탭(«광고 보고 잠금해제»)이 광고 전에 연 페이월(lib/app/gatePaywall ①) — 닫으면 광고가 이어진다
  'ad_nofill',                      // ★11/16 네이티브 보상형 광고가 안 나왔을 때 대체 30초 창 전에 연 페이월(lib/app/gatePaywall ②)
  'os_ask_a_show', 'os_ask_a_cta', 'os_ask_a_buy', 'os_ask_a_close', 'os_ask_a_ad', 'os_ask_a_code', 'os_ask_a_restore', 'os_ask_a_terms', 'os_ask_a_privacy', 'os_ask_a_monthly', 'os_ask_a_annual', 'os_ask_a_lifetime',
  'os_ask_b_show', 'os_ask_b_cta', 'os_ask_b_buy', 'os_ask_b_close', 'os_ask_b_ad', 'os_ask_b_code', 'os_ask_b_restore', 'os_ask_b_terms', 'os_ask_b_privacy', 'os_ask_b_monthly', 'os_ask_b_annual', 'os_ask_b_lifetime',
  'os_ask_c_show', 'os_ask_c_cta', 'os_ask_c_buy', 'os_ask_c_close', 'os_ask_c_ad', 'os_ask_c_code', 'os_ask_c_restore', 'os_ask_c_terms', 'os_ask_c_privacy', 'os_ask_c_monthly', 'os_ask_c_annual', 'os_ask_c_lifetime',
  'os_autoopen', 'os_auto_route', 'os_auto_used', 'os_auto_blocked', 'os_auto_timeout', 'os_auto_nocard', 'os_auto_storage', 'os_ao_try', 'os_ao_off', 'os_ao_wait',
  'os_target', 'os_switch_off', 'os_switch_fail', 'os_tier', 'os_session', 'os_fallback', 'os_skip', 'os_adpass', 'os_pub', 'os_nocard', 'os_card_seen', 'os_card_tap', // onestock_why 전용
  'follow_save', 'follow_card_shown', 'follow_card_tap', 'follow_card_close',
  'hard_gate_onestock', 'card', 'self', 'hard_gate', 'hard_gate_all', 'hg_entitled', 'hg_mark', 'hg_noiap', 'hg_status', 'hg_nooffer', 'hg_timeout', 'hg_error', 'hg_ready', 'hg_stale',
  'hg_st_restart', 'hg_st_late', 'hg_st_leave_lt1', 'hg_st_leave_1to3', 'hg_st_leave_3p', // ★12/23 hg_stale 을 까닭별로(기존 관문 hg_all_skip 전용)
  'hg_st_held', ...EXISTING_GATE_DIAGNOSTICS,
  'hg_nr_existing', 'hg_nr_onb', 'hg_nr_switch', 'hg_nr_tier', 'hg_nr_adpass', 'hg_nr_granted', 'hg_nr_stale',
  'hg_nr_stock', 'hg_nr_doc', 'hg_nr_hidden', 'hg_nr_unmount', 'hg_nr_held', 'hg_nr_closed', 'hg_nr_beacon', 'hg_nr_other',
  'hg_cfg_fail', 'hg_cfg_retry_ok', 'hg_cfg_cached',
  'hg_cfg_gate_timeout', 'hg_cfg_gate_503', 'hg_cfg_gate_other',
  'hg_cfg_stock_timeout', 'hg_cfg_stock_503', 'hg_cfg_stock_other',
  'hg_ms_chunk_lt2', 'hg_ms_chunk_2to5', 'hg_ms_chunk_5to8', 'hg_ms_chunk_8p',
  'hg_ms_rc_lt2', 'hg_ms_rc_2to5', 'hg_ms_rc_5to8', 'hg_ms_rc_8p',
  'hg_ms_offer_lt2', 'hg_ms_offer_2to5', 'hg_ms_offer_5to8', 'hg_ms_offer_8p',
  'hg_ms_elig_lt2', 'hg_ms_elig_2to5', 'hg_ms_elig_5to8', 'hg_ms_elig_8p',
  'hg_ent_pro', 'hg_ent_shared', 'hg_ent_pending', 'hg_off_mark', 'hg_off_switch', 'hg_off_plat',
  'hg_pass12', 'hg_reach3', 'hg_age72', 'hg_trial12', 'hg_run1', 'hg_run2', 'hg_run3', 'hg_run4p', 'hg_run_unknown',
  // ★12/20 신규 관문 청크 선로딩(hg_pf_*: 시작 · 완료 소요 구간 · 실패)과 같은 세션 1회 재시도(hg_rt_*: 예약 cfg·to → 결과) — fr_judge 전용
  'hg_pf_start', 'hg_pf_lt2', 'hg_pf_2to5', 'hg_pf_5to8', 'hg_pf_8p', 'hg_pf_fail',
  'hg_rt_cfg', 'hg_rt_to', 'hg_rt_open', 'hg_rt_busy', 'hg_rt_nocfg', 'hg_rt_off', 'hg_rt_fail', 'hg_rt_gone',
  'first_run',                      // ★11/16 첫 실행이 끝난 직후 1회 «7일 무료 체험» 페이월(lib/app/firstRunPaywall — 체험 자격 확인된 무료 사용자만)
  ...CODE_PURCHASE_SRCS,
  'reoffer', 'reverse24', 'day0', 'd0_off', 'd0_pro', 'd0_seen', 'd0_sheet', 'd0_bg', 'd0_nocard', 'd0_trial',
  'hg_restore_none', 'hg_restore_focus', 'hg_restore_cta',
  'code_miss', 'cm_noelig', 'cm_noprice', 'cm_day', 'cm_sheet', 'cm_pro', 'cm_busy', 'cm_onb', 'cm_store', 'cm_unknown', 'cm_inline', 'cm_inline_cta', 'cm_back', 'cm_touch',   // ★12/9 c29 열린 결제 화면 안 «코드가 안 됐나요» 보임·그 뒤 체험 버튼
  'trial_announce',                 // ★11/16 밤 기존 무료 사용자 1회 «새로 생긴 7일 무료 체험» 페이월(lib/app/trialAnnounce — 체험 자격·이력 0 확인된 무료 사용자만, 앱 포그라운드 때)
  'tpush_ai', 'tpush_day1',         // ★11/18 체험자 알림 다시 묻기의 트리거(trial_push_* 전용 — 구매 출처로 쓰지 않는다): 내 종목 첫 AI 한 줄 · 체험 다음 날 첫 실행
  'rw_more', 'rw_open', 'rw_cta', 'rw_buy', // ★11/20 광고 잠금해제 계측 전용(구매 출처로 쓰지 않는다): reward_ok 의 «다른 잠금이 이미 열림» · rw_then 의 열림·버튼·결제
  // ★11/20 첫 실행 체험 페이월 판정(fr_judge 전용 — 구매 출처로 쓰지 않는다, lib/app/firstRunPaywall FIRST_RUN_SKIPS 와 같아야 한다)
  'fr_try', 'fr_late',              // 판정 시작(네이티브·첫 실행을 막 마침) · 재시도 끝에 또는 예전 상한(8초) 뒤에 보였다
  'fr_pro', 'fr_seen', 'fr_noiap', 'fr_noelig', 'fr_unk', 'fr_nooffer', 'fr_wait', 'fr_chk', 'fr_busy', // 안 보인 이유: PRO(코드 포함)·결제 중 · 이미 봄/저장소 막힘 · 결제 불가 · 체험 자격 없음(확정) · 자격 끝내 모름 · 오퍼링 없음 · PRO 상태 못 받음 · 스토어 재조회 실패 · 다른 시트·페이월과 겹침
  // ★11/20 스토어 평점 요청(rv_* 전용 — 구매 출처로 쓰지 않는다, lib/app/reviewBeacon)
  'rv_yes', 'rv_no',                // rv_cap: InAppReview 플러그인 있음 · 없음
  'rv_day', 'rv_run', 'rv_watch', 'rv_ai', 'rv_intel', 'rv_earn', 'rv_push', 'rv_pro', // 순간: 사용일 2·7 · 앱 실행(3·4·10번째) · 담기 2번째 · ✦AI 한 줄 2번째 · 인텔 열람 2·7 · 실적(발표 완료 행·범위 안 반응) · 알림 탭 · PRO 성공
  'rv_modal', 'rv_ad', 'rv_gift', 'rv_hidden', 'rv_today', 'rv_gone', 'rv_noplug', // 못 부른 이유: 시트·페이월 떠 있음 · 광고 중·직후 · 선물 안내 직후 · 앱이 뒤로 감 · 오늘 다른 순간이 이미 물음 · 화면 이동·취소 · 플러그인 없음
  // ★11/22 블랙프라이데이 앱 안 안내(lib/app/blackFriday): bf_sheet = 자동 1회 시트가 보였다(open) · bf_line = 페이월·설정 블프 줄이 연 시트(open)
  //   bf_sy·bf_sm = 시트의 연간·월간 단추(code_open → 돌아와 PRO 면 code_pro)
  'bf_sheet', 'bf_line', 'bf_sy', 'bf_sm',
  // ★11/23 무료 네이티브 사용자 «하루 한 번» 앱 열 때 체험 페이월(lib/app/dailyPaywall — 첫 실행 직후 세션 제외 · 스토어 재조회 무료 확인 · 다른 시트와 같은 날 겹치지 않게): open·cta·buy_*
  'daily_open',
  // ★11/24 웜 블프 카드(lib/app/warmBf — iOS 코드·체험 PRO 중 자동 갱신 꺼진 사람 · 블프 기간): warm_bf = 자동 카드(open) · warm_bf_plans = 체험 종료 안내 «PRO 요금제 보기»가 연 카드(open)
  //   단추: 연간 = 그 출처 그대로 · 월간 = warm_bf_m / warm_bf_pm (code_open = 애플 적용 창 열기 · code_pro = 돌아와 «자동 갱신 켜짐» 확인 = 전환)
  //   warm_bf_reg = 카드의 «다른 요금제 보기»가 연 정가 페이월(open·cta·buy_*)
  'warm_bf', 'warm_bf_plans', 'warm_bf_m', 'warm_bf_pm', 'warm_bf_reg',
  // ★11/24 오후 안드로이드 블프 «진짜 할인»(lib/app/androidBf — Play 개발자 결정 오퍼 bf-annual-50 · expired-50-1m, 앱 안 결제):
  //   bf_and = 자동 1회 시트(open) · bf_and_line = 페이월 블프 줄이 연 시트(open) · bf_and_y·bf_and_m = 시트의 연간·월간 단추(cta · buy_ok/cancel/err)
  //   warm_bf_and = 웜 카드(Play 체험 갱신 끔 · open) · warm_bf_and_y·warm_bf_and_m = 웜 카드 단추(cta · buy_*)
  //   bf_and_reg = 블프에서 넘어간 정가 페이월(오퍼 없음·결제 오류·다른 요금제 보기 — open·cta·buy_*) · bf_and_noopt = 보이려 했는데 기기에 오퍼가 없었다(open)
  'bf_pw',          // ★11/26 정가 페이월 안 «블프 연간 첫 1년 50%» 카드(lib/app/bfPaywall): open = 카드가 보였다 · cta = 카드가 고른 채 결제 단추 · code_open·code_pro = 애플 적용 창·복귀
  'wb_try', 'wb_ok', 'wb_off', 'wb_noinfo', 'wb_nopro', 'wb_store', 'wb_period', 'wb_renew', 'wb_family', 'wb_paid', 'wb_exp', 'wb_prod', 'wb_noprice', 'wb_late', // wb_why 전용
  'bf_and', 'bf_and_line', 'bf_and_y', 'bf_and_m', 'warm_bf_and', 'warm_bf_and_y', 'warm_bf_and_m', 'bf_and_reg', 'bf_and_noopt',
  // ★11/27 갱신 끈 체험 안내 안의 블프 단추(lib/app/trialRenewalOff · TrialRenewalOffNotice): trial_off_bf = 블프 기간 «이어가기» 1회 시트(trial_off_* 단계)
  //   tk_bf = 시트 안 블프 줄이 보였다(open) · 연간 단추(cta·code_open·code_pro) · tk_bf_m = 월간 단추(cta·code_open·code_pro — code_pro = 돌아와 «자동 갱신 켜짐»)
  'hg_opt_trial', 'hg_opt_base_free', 'hg_opt_base_none', 'hg_opt_other_free', 'hg_opt_other_none',
  'trial_off_bf', 'tk_bf', 'tk_bf_m', 'tk_u0', 'tk_u2', 'tk_u5',
  ...GATE_ASK_REASONS, // gate_ask_pick 전용 — 구매 출처로 쓰지 않는다
] as const;
export type FunnelSrc = (typeof FUNNEL_SRCS)[number];

export function codePurchaseSrc(src?: FunnelSrc): FunnelSrc {
  const code = `${src}_code`;
  return CODE_PURCHASE_SRCS.find(value => value === code) ?? 'coupon_code';
}

// 양쪽 모두 신규 제안과 이후 신규 관문만 비교한다. 복원·코드·별도 할인·설정은 제외.
export function reverse24Metric(stage: FunnelStage, src: FunnelSrc, platform: FunnelPlatform, arm: unknown, moment?: unknown) {
  if (platform === 'web' || (arm !== 'c' && arm !== 'r')) return null;
  if (stage === 'reverse24_assign' && src === 'app') return { arm, metric: 'assign' };
  if (stage === 'reverse24_start' && src === 'app' && arm === 'r') return { arm, metric: 'start' };
  if (!['open', 'cta', 'buy_ok', 'buy_cancel'].includes(stage) ||
    !['reverse24', 'day0', 'first_run', 'hard_gate', 'hard_gate_onestock'].includes(src)) return null;
  if (src === 'reverse24' && arm !== 'r') return null;
  const route = src === 'reverse24' && stage === 'open' && (moment === 'detail' || moment === 'save' || moment === 'expiry')
    ? moment : undefined;
  return { arm, metric: stage, route };
}

/** 질문은 앱의 기존 관문에서만, 이유는 고른 답으로만 온다. 그 밖의 조합은 세지 않는다. */
export function validGateAsk(stage: FunnelStage, src: FunnelSrc, platform: FunnelPlatform) {
  return platform !== 'web' && (stage === 'gate_ask_show' ? src === 'hard_gate_all'
    : stage === 'gate_ask_pick' && GATE_ASK_REASONS.some(reason => reason === src));
}

export const DAY0_ROUTES = ['detail_timer', 'detail_leave', 'dashboard', 'resume', 'no_stock_timer'] as const;
export type Day0Route = (typeof DAY0_ROUTES)[number];
export function day0OpenRoute(stage: FunnelStage, src: FunnelSrc, value: unknown) {
  if (stage === 'open' && src === 'day0') return DAY0_ROUTES.find(route => route === value);
}

export const FIRST_ACTIONS = ['cta', 'code', 'restore', 'close', 'plan_change', 'ad'] as const;
export type FirstAction = (typeof FIRST_ACTIONS)[number];
export const isFirstAction = (value: unknown): value is FirstAction => FIRST_ACTIONS.some(action => action === value);

const storefrontCodes = [
  ['IN', 'IND'], ['US', 'USA'], ['KR', 'KOR'], ['JP', 'JPN'], ['ID', 'IDN'], ['PH', 'PHL'],
  ['BR', 'BRA'], ['GB', 'GBR'], ['DE', 'DEU'], ['VN', 'VNM'], ['PK', 'PAK'], ['BD', 'BGD'],
  ['NG', 'NGA'], ['EG', 'EGY'], ['TR', 'TUR'], ['MX', 'MEX'],
  ['CA', 'CAN'], ['AU', 'AUS'], // 2026-12-24 배포 전 기록은 other 에 섞여 있다
] as const;

export function cancelCountry(value: unknown) {
  if (value === 'other') return 'other';
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (code === 'XX' || !/^[A-Z]{2,3}$/.test(code)) return 'xx';
  return storefrontCodes.find(([two, three]) => code === two || code === three)?.[0] ?? 'other';
}

export type AndroidLegalStage = 'onb_show' | 'onb_hide' | 'onb_done';
export function isAndroidLegalEvent(stage: FunnelStage, src: FunnelSrc, platform: FunnelPlatform): stage is AndroidLegalStage {
  return platform === 'android' && src === 'onb_legal'
    && (stage === 'onb_show' || stage === 'onb_hide' || stage === 'onb_done');
}

export const LEGAL_TIME_BUCKETS = ['lt3', '3to10', '10to30', 'gt30'] as const;
export type LegalTimeBucket = typeof LEGAL_TIME_BUCKETS[number];
export function isLegalTimeBucket(value: unknown): value is LegalTimeBucket {
  return LEGAL_TIME_BUCKETS.some(bucket => value === bucket);
}

// Why the India prepaid card stayed hidden after an Android cancel (12/8).
// not_in·error go to prepaid_skip. no_offering·no_package·mismatch keep counting as the
// existing prepaid_hidden_mismatch (same totals as before) with the reason as a breakdown.
export const PREPAID_SKIP_REASONS = ['not_in', 'error'] as const;
export type PrepaidSkipReason = typeof PREPAID_SKIP_REASONS[number];
export function isPrepaidSkipReason(value: unknown): value is PrepaidSkipReason {
  return PREPAID_SKIP_REASONS.some(reason => reason === value);
}
export const PREPAID_HIDDEN_REASONS = ['no_offering', 'no_package', 'mismatch'] as const;
export type PrepaidHiddenReason = typeof PREPAID_HIDDEN_REASONS[number];
export function isPrepaidHiddenReason(value: unknown): value is PrepaidHiddenReason {
  return PREPAID_HIDDEN_REASONS.some(reason => reason === value);
}

export const FUNNEL_PLATFORMS = ['ios', 'android', 'web'] as const;
export type FunnelPlatform = (typeof FUNNEL_PLATFORMS)[number];

export const isFirstRunTrialSource = (src: unknown) => src === 'first_run' || src === 'day0';
export const isGateValueSurface = (src: unknown) => src === 'hard_gate' || src === 'hard_gate_all' || isFirstRunTrialSource(src);
export type GateVariant = 'value' | 'base' | 'mine' | 'mineai' | 'whypop' | 'adback';   // mine = ★12/10 «내 종목 다음 사건» 카드
export type GateLocale = 'ko' | 'en' | 'ja';

export type GateOffer = {
  phase: 'regular' | 's1';
  plan: 'monthly' | 'annual';
  trial: 'week' | 'other' | 'none';
};

/** 신규 관문 첫 표시 전용. 월간·연간 중 실제 선택된 상품과 그 시점의 카드만 센다. */
export function gateOfferAtOpen(src: FunnelSrc, platform: FunnelPlatform, locale: unknown, variant: unknown,
  phase: unknown, plan: unknown, trial: unknown) {
  if (src !== 'hard_gate' || platform === 'web' || (phase !== 'regular' && phase !== 's1') ||
      (plan !== 'monthly' && plan !== 'annual') || (trial !== 'week' && trial !== 'other' && trial !== 'none')) return null;
  const gate = gateFunnelDetail('open', src, locale, variant);
  return gate ? { locale: gate.locale, variant: gate.variant, phase, plan, trial } as const : null;
}

export type PlayNoticeArm = 'c' | 't';
export type PurchaseDetail = {
  plan: 'monthly' | 'annual' | 'lifetime';
  trial: 0 | 1;
  currency: string;
  locale: GateLocale;
};

export function isPlayNoticeSource(src: FunnelSrc) {
  return src === 'hard_gate' || src === 'hard_gate_all' || src === 'hard_gate_onestock' ||
    isFirstRunTrialSource(src) || src === 'gate_first' || src === 'ad_nofill' || src === 'dash_gate' || src === 'value_wall';
}

export function isBuyResult(stage: FunnelStage) {
  return stage === 'buy_cancel' || stage === 'buy_ok' || stage === 'buy_err';
}

export function playNoticeArm(stage: FunnelStage, src: FunnelSrc, platform: FunnelPlatform, arm: unknown) {
  if (platform === 'android' && isPlayNoticeSource(src) && (arm === 'c' || arm === 't') &&
      (stage === 'open' || stage === 'cta' || isBuyResult(stage))) return arm;
}

let currencies: Set<string> | undefined;
function purchaseCurrency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) return 'xx';
  // 구형 WebView도 스토어 통화를 전달한다. 서버에서 같은 ISO 목록을 다시 검사한다.
  if (typeof Intl.supportedValuesOf === 'function') {
    currencies ??= new Set(Intl.supportedValuesOf('currency'));
    if (!currencies.has(value)) return 'xx';
  }
  return value;
}

export function purchaseDetail(stage: FunnelStage, platform: FunnelPlatform, plan: unknown, trial: unknown, currency: unknown, locale: unknown): PurchaseDetail | undefined {
  if (platform === 'web' || !isBuyResult(stage) || (plan !== 'monthly' && plan !== 'annual' && plan !== 'lifetime') ||
      (locale !== 'en' && locale !== 'ko' && locale !== 'ja') || (trial !== 0 && trial !== 1 && trial !== '0' && trial !== '1')) return;
  return { plan, locale, trial: Number(trial) === 1 ? 1 : 0,
    currency: purchaseCurrency(currency) };
}

export function notifMystockDetail(stage: FunnelStage, src: FunnelSrc, value: unknown): 0 | 1 | null {
  if (src !== 'onb_notif' || (stage !== 'onb_show' && stage !== 'onb_done')) return null;
  if (value === 1 || value === '1') return 1;
  if (value === 0 || value === '0') return 0;
  return null;
}

export function gateFunnelDetail(stage: FunnelStage, src: FunnelSrc, locale: unknown, variant: unknown, rcpt?: unknown) {
  if (locale !== 'ko' && locale !== 'en' && locale !== 'ja') return null;
  if (!isGateValueSurface(src) && !(src === 'hard_gate_onestock' && stage === 'gate_value_shown')) return null;
  if (variant !== 'base' && variant !== 'value' && variant !== 'mine' && variant !== 'mineai' && variant !== 'whypop' && variant !== 'adback') return null;
  if (stage !== 'open' && stage !== 'cta' && !(stage === 'gate_value_shown' && variant !== 'base')) return null;
  const receipt = (rcpt === 1 || rcpt === '1') && isGateValueSurface(src) && variant !== 'base' && stage !== 'open';
  return { locale, variant, ...(receipt && { rcpt: 1 as const }) } as const;
}

const STAGE_SET = new Set<string>(FUNNEL_STAGES);
const SRC_SET = new Set<string>(FUNNEL_SRCS);
const PLAT_SET = new Set<string>(FUNNEL_PLATFORMS);

export const isFunnelStage = (x: unknown): x is FunnelStage => typeof x === 'string' && STAGE_SET.has(x);
export const isFunnelSrc = (x: unknown): x is FunnelSrc => typeof x === 'string' && SRC_SET.has(x);
export const isFunnelPlatform = (x: unknown): x is FunnelPlatform => typeof x === 'string' && PLAT_SET.has(x);

/** 앱 버전 — 숫자 점 형식만(최대 4마디·15자). 아니면 'na'. */
export function normalizeVersion(v: unknown): string {
  const s = String(v ?? '').trim();
  return s.length <= 15 && /^\d{1,3}(\.\d{1,3}){0,3}$/.test(s) ? s : 'na';
}

const adPassFailureCodes = new Set([
  'unavailable', 'blocked_attempt', 'blocked_ineligible', 'blocked_day', 'blocked_offer', 'blocked_pending', 'blocked_store_flow',
]);

/**
 * 오류 코드 — RevenueCat PURCHASES_ERROR_CODE("0"~"42") → rc<숫자>, 우리 서비스의 사유 → 짧은 이름.
 *   rc1 = 사용자 취소 · rc2 = 스토어 문제 · rc3 = 결제 불가 기기 · rc5 = 상품 없음 · rc10 = 네트워크
 *   rc11 = 자격 오류(Play 서비스 계정 등) · rc15 = 이미 진행 중 · rc20 = 결제 대기 · rc23 = 설정 오류
 *   iap = 이 기기에서 구매 불가(웹·SDK 미설정) · nooffer = 스토어 가격(오퍼링) 없음 · noent = 결제됐는데 권한 미반영
 */
export function normalizeCode(c: unknown, stage?: FunnelStage): string {
  const s = String(c ?? '').trim().toLowerCase();
  if (stage === 'hg_adpass_fail' && adPassFailureCodes.has(s)) return s;
  if (/^rc\d{1,2}$/.test(s)) return s;
  if (s === 'iap' || s === 'nooffer' || s === 'noent') return s;
  return 'x';
}

/** 구매·복원 결과(PurchaseOutcome) → 퍼널 단계와 코드. */
export type OutcomeLike = { ok: boolean; isPro: boolean; busy?: true; cancelled?: boolean; error?: string; code?: string; sandbox?: true };
/** 시험(샌드박스) 결제를 따로 세는 단계 — 합계에는 그대로 들어가고, 포함분만 별도 키에 적는다(2026-12-24). */
export const SANDBOX_STAGES = ['buy_ok', 'hg_trial_start'] as const;
export const isSandboxStage = (stage: FunnelStage): boolean => SANDBOX_STAGES.some(s => s === stage);
export function outcomeStage(kind: 'buy' | 'restore', o: OutcomeLike): { stage: FunnelStage; code?: string } | null {
  if (kind === 'buy' && o.busy) return null;
  const code = o.code ? normalizeCode(o.code)
    : o.error === 'iap_unavailable' ? 'iap' : o.error === 'no_offering' ? 'nooffer' : 'x';
  if (kind === 'buy') {
    if (o.ok) return o.isPro ? { stage: 'buy_ok' } : { stage: 'buy_ok', code: 'noent' };
    if (o.cancelled) return { stage: 'buy_cancel' };
    return { stage: 'buy_err', code };
  }
  if (o.ok) return { stage: o.isPro ? 'restore_ok' : 'restore_none' };
  return { stage: 'restore_err', code };
}

/**
 * 레디스 키. 접두사 fx·fxp 는 redisClient 의 복제 정책(REPLICATE_PREFIXES·UPSTASH_ONLY_PREFIXES) 밖 →
 *   TTL 쓰기는 EC2 에만 간다(Upstash 명령 0 — 프록시 장애 때만 폴백). 프리뷰·로컬은 fxp(운영 숫자 오염 방지).
 *   ①  <ns>:<단계>:<출처>:<플랫폼>:<ET날짜>   정수 — 퍼널 본표
 *   ②  <ns>:v:<ET날짜>   {"단계|플랫폼|버전": n}   버전별(열린 목록이라 한 키에 모은다)
 *   ③  <ns>:c:<ET날짜>   {"단계|플랫폼|코드": n}   오류 코드별(오류·noent 일 때만)
 */
export function funnelNs(vercelEnv: string | undefined): 'fx' | 'fxp' {
  return vercelEnv === 'production' ? 'fx' : 'fxp';
}
export function funnelKeys(ns: string, day: string, stage: FunnelStage, src: FunnelSrc, plat: FunnelPlatform) {
  return {
    main: `${ns}:${stage}:${src}:${plat}:${day}`,
    ver: `${ns}:v:${day}`,
    code: `${ns}:c:${day}`,
  };
}

/** 미국 동부 날짜(YYYY-MM-DD) — /app 의 etDate()·mkt:attr 키와 같은 날짜 경계. */
export function etDay(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
