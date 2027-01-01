#!/usr/bin/env node
/* ============================================================================
 * mkt-funnel — ① 구독 퍼널(페이월 열림 → 구매 버튼 → 결제 결과·복원) ② 스마트링크 «어디서 왔나»
 *
 * 사용: node scripts/mkt-funnel.js [일수=7] [--preview]
 *   --preview  프리뷰·로컬 배포가 쓴 칸(fxp:·refp:)을 읽는다 — 검증용. 운영 숫자는 fx:·ref:
 *
 * 읽는 키(쓰는 쪽: src/app/api/funnel-hit · src/lib/marketing/clickRef.ts, 2026-09-30 브랜치 growth/funnel-metrics)
 *   fx:<단계>:<출처>:<플랫폼>:<ET날짜>          정수
 *   fx:v:<ET날짜> {"단계|플랫폼|버전": n}      fx:c:<ET날짜> {"단계|플랫폼|코드": n}
 *   ref:<앱>:<from>:<ET날짜> {"기기|유입분류": n}
 * 전부 EC2 레디스(프록시 /mget, 읽기만). 날짜는 미국 동부(mkt:attr 와 같은 경계).
 * 안드로이드 앱도 퍼널을 보낸다(2026-10-14 Play 앱 상호작용 선언 — src/lib/app/funnelBeacon.ts FUNNEL_SEND_ANDROID).
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

// ── 닫힌 목록 — src/lib/app/funnelSchema.ts 와 같아야 한다(tests/funnel.test.ts 가 대조) ──
const HG_SHOWN = ['hg_annual_trial', 'hg_annual_price', 'hg_monthly_trial', 'hg_monthly_price'];
const HG_AD_PASS = ['hg_adpass_show', 'hg_adpass_start', 'hg_adpass_ad', 'hg_adpass_ok', 'hg_adpass_fail', 'hg_trial_start', 'hg_adpass_cap'];
const HG_CANCEL = ['hg_cancel_lt2', 'hg_cancel_2to10', 'hg_cancel_gt10'];
const HG_OPTIONS = ['hg_opt_trial', 'hg_opt_base_free', 'hg_opt_base_none', 'hg_opt_other_free', 'hg_opt_other_none'];
const VIEW_SCREENS = ['dash', 'earnings', 'flow', 'intel', 'guardian', 'heatmap', 'rankings', 'lenses', 'movers', 'cmd'];
const PAID_OFF_STAGES = ['paid_off_show', 'paid_off_manage', 'paid_off_renew_on'];
const ANNUAL_SW_STAGES = ['annual_sw_show', 'annual_sw_manage'];
const BILL_FIX_STAGES = ['bill_fix_show', 'bill_fix_manage'];
const PRICE_OFFER_STAGES = ['price_offer_shown', 'price_offer_tap', 'price_offer_success', 'price_offer_cancel', 'price_offer_error'];
const PO_SKIPS = { po_off: '스위치 꺼짐', po_error: '설정 조회 실패', po_nosnap: '고객 정보 못 읽음', po_notrial: '스토어 체험 아님(코드·유료 이력 등)', po_period: '체험 기간 불일치·만료', po_cantbuy: '구매 불가(갱신 켜짐·Play 요금제)', po_state: '1회 기록 불일치', po_nooffer: '할인 상품 못 받음', po_held: '다른 시트 표시 중' };
const ONE_STOCK_STAGES = ['onestock_card_shown', 'onestock_open', 'onestock_gate', 'onestock_why'];
const ASK_ACTIONS = ['show', 'cta', 'buy', 'close', 'ad', 'code', 'restore', 'terms', 'privacy', 'monthly', 'annual', 'lifetime'];
const ONE_STOCK_WHY = [...['a', 'b', 'c'].flatMap(moment => ASK_ACTIONS.map(action => `os_ask_${moment}_${action}`)), 'os_autoopen', 'os_auto_route', 'os_auto_used', 'os_auto_blocked', 'os_auto_timeout', 'os_auto_nocard', 'os_auto_storage', 'os_ao_try', 'os_ao_off', 'os_ao_wait', 'os_target', 'os_switch_off', 'os_switch_fail', 'os_tier', 'os_session', 'os_fallback', 'os_skip', 'os_adpass', 'os_pub', 'os_nocard', 'os_card_seen', 'os_card_tap', 'follow_save', 'follow_card_shown', 'follow_card_tap', 'follow_card_close'];
const PREPAID_STAGES = ['prepaid_shown', 'prepaid_tap', 'prepaid_success', 'prepaid_cancel', 'prepaid_pending', 'prepaid_error', 'prepaid_pending_ent', 'prepaid_hidden_mismatch'];
const SHOCK_STAGES = ['shock_card_shown', 'shock_card_expand', 'shock_card_paywall'];
const WHY_STAGES = ['why_dash', 'why_hero', 'why_list', 'why_first'];
const WHY_BOARD_STAGES = ['whyb_seen', 'whyb_next', 'whyb_open', 'whyb_add', 'whyb_share'];
const YEAR_CARD_STAGES = ['year_mine', 'year_pick', 'year_make', 'year_add', 'year_share', 'year_stock'];
const WIDGET_STAGES = ['widget_tip_show', 'widget_tip_open', 'widget_open'];
const HG_READY_RESULTS = {
  hg_rd_open: '열림 확인', hg_rd_pro: '늦은 PRO', hg_rd_busy: '결제·코드 중', hg_rd_ad: '광고 이용권', hg_rd_off: '스위치 꺼짐',
  hg_rd_leave: '백그라운드', hg_rd_doc: '문서 이동', hg_rd_replaced: '새 준비로 교체', hg_rd_recheck: '재확인 실패', hg_rd_unmount: '화면 종료',
};
const HG_ALL_DIAG = ['hg_same_fg', ...Object.keys(HG_READY_RESULTS)];
const HG_ALL_CTA = ['hg_cta_ready', 'hg_cta_disabled', 'hg_cta_clipped', 'hg_cta_covered'];
const GATE_ASK_STAGES = ['gate_ask_show', 'gate_ask_pick'];
const GATE_ASK_REASONS = { ga_more: '더 써 보고', ga_renew: '자동 결제 걱정', ga_price: '가격', ga_value: '무엇이 열리는지 모름', ga_code: '쿠폰 찾는 중' };
const CTA_VISIBILITY = ['cta_seen', 'cta_below', 'cta_scrolled'];
const FIRST_ACTIONS = ['cta', 'code', 'restore', 'close', 'plan_change', 'ad'];
const PLAY_RETRY_MORE_SRCS = [
  'settings', 'value_wall', 'ad_modal', 'dash_gate', 'wl_paywall', 'gate_first', 'ad_nofill', 'trial_announce', 'daily_open',
];
const PLAY_RETRY_STAGES = ['retry_show', 'play_cancel_reason', 'retry_cta', 'retry_ok', 'retry_cancel'];
const STAGES = ['s1_offer_reach', 'native_open', 'play_trial', 'reverse24_assign', 'reverse24_start', 'return2_enrolled', 'return2_open_72h', ...ONE_STOCK_STAGES, ...PREPAID_STAGES, 'prepaid_skip', 'cancel_country', ...PLAY_RETRY_STAGES, ...SHOCK_STAGES, ...WHY_STAGES, ...WHY_BOARD_STAGES, ...YEAR_CARD_STAGES, ...WIDGET_STAGES, 'avgcalc_open', 'open', 'cta', 'close', ...CTA_VISIBILITY, 'first_act', 'gate_value_shown', 'hg_offer_at_open', 'trial_default_annual', 'trial_default_monthly', 'trial_cta_annual', 'trial_cta_monthly', 'hg_ios_trial', 'hg_ios_plain', ...HG_SHOWN, ...HG_CANCEL, ...HG_AD_PASS, 'trial_start_route', 'trial_start_drop', 'hg_all_check', 'hg_all_skip', 'hg_all_diag', ...HG_ALL_CTA, ...GATE_ASK_STAGES, 'buy_ok', 'buy_cancel', 'buy_err', 'restore_ok', 'restore_none', 'restore_err', 'code_open', 'code_cta', 'code_pro', 'push_open', 'view', 'active', 'ai_seen', 'ai_tap', 'onb_show', 'onb_done', 'onb_skip', 'onb_pick', 'onb_perm', 'onb_card', 'onb_nudge', 'onb_pin', 'onb_tap', 'onb_check', 'onb_hide', 'onb_back', 'trial_notice_show', 'trial_notice_manage', 'trial_notice_snooze', 'cancel_reason:show', 'cancel_reason:skip', 'cancel_reason:price', 'cancel_reason:not_used', 'cancel_reason:missing_feature', 'cancel_reason:other_app', 'cancel_reason:other', ...PRICE_OFFER_STAGES, 'price_offer_skip', ...PAID_OFF_STAGES, ...ANNUAL_SW_STAGES, ...BILL_FIX_STAGES, 'trial_off_show', 'trial_off_manage', 'trial_off_close', 'trial_off_expired', 'trial_off_plans', 'trial_push_shown', 'trial_push_accept', 'trial_push_os_granted', 'trial_push_os_denied', 'trial_push_dismiss', 'fr_judge', 'reward_ok', 'rv_cap', 'rv_ask', 'rv_block', 'rv_why', 'wb_why', 'promo_ask_show', 'promo_ask_yes', 'promo_ask_no', 'tk_use', 'rw_then'];   // rv_* = 스토어 평점 요청(11/20, lib/app/reviewBeacon) · fr_judge = 첫 실행 체험 페이월 판정(11/20, 출처 fr_*) · reward_ok = 광고 잠금해제 주어짐(11/20, 출처 value_wall·ad_modal) · onb_* = 첫 실행 «가치 먼저» 단계(2026-10-12, 출처 onb_*) · code_* = 🎟 쿠폰 코드 입력(2026-10-05) · code_cta = 안드 안내 시트 [계속](2026-10-06) · push_open·active = 푸시 탭·앱 활성(2026-10-12) · ai_* = «내 종목» AI 한 줄 보임·누름(2026-10-12, 출처 wl_ai)
const HG_SKIP_REASONS = ['hg_ent_pro', 'hg_ent_shared', 'hg_ent_pending', 'hg_off_mark', 'hg_off_switch', 'hg_off_plat'];
const HG_UNOPENED = {
  hg_nr_existing: '기존 분기', hg_nr_onb: '안내 미완료', hg_nr_switch: '회차 스위치', hg_nr_tier: '등급 대기',
  hg_nr_adpass: '광고 권한 확인', hg_nr_granted: '광고 이용 중', hg_nr_stale: '회차 교체', hg_nr_stock: '종목 1개',
  hg_nr_doc: '약관·개인정보', hg_nr_hidden: '백그라운드·종료', hg_nr_unmount: '화면 해제', hg_nr_held: '이전 시트 유지',
  hg_nr_closed: '열림 전 닫힘', hg_nr_beacon: '열림 계측 로드 실패', hg_nr_other: '기타 15초',
};
const HG_PHASES = { chunk: '청크', rc: 'RC 초기화', offer: '오퍼링', elig: '자격' };
const HG_BUCKETS = ['lt2', '2to5', '5to8', '8p'];
const HG_TIMINGS = Object.keys(HG_PHASES).flatMap(phase => HG_BUCKETS.map(b => `hg_ms_${phase}_${b}`));
const HG_CONFIG_SRCS = ['hg_cfg_fail', 'hg_cfg_retry_ok', 'hg_cfg_cached',
  'hg_cfg_gate_timeout', 'hg_cfg_gate_503', 'hg_cfg_gate_other',
  'hg_cfg_stock_timeout', 'hg_cfg_stock_503', 'hg_cfg_stock_other'];
const HG_RUN_SRCS = ['hg_pass12', 'hg_reach3', 'hg_age72', 'hg_trial12', 'hg_run1', 'hg_run2', 'hg_run3', 'hg_run4p', 'hg_run_unknown'];
// ★12/20 관문 청크 선로딩·같은 세션 1회 재시도(fr_judge 전용)
const HG_RECOVER_SRCS = ['hg_pf_start', 'hg_pf_lt2', 'hg_pf_2to5', 'hg_pf_5to8', 'hg_pf_8p', 'hg_pf_fail',
  'hg_rt_cfg', 'hg_rt_to', 'hg_rt_open', 'hg_rt_busy', 'hg_rt_nocfg', 'hg_rt_off', 'hg_rt_fail', 'hg_rt_gone'];
const CODE_MISS_WHY = { cm_noelig: '체험 자격 없음', cm_noprice: '상품·가격 못 받음', cm_day: '24시간 이내', cm_sheet: '다른 시트·화면', cm_pro: 'PRO', cm_busy: '결제 중', cm_onb: '첫 실행 안내', cm_store: '기기 저장 실패', cm_unknown: '스토어 확인 불가' };
const NEWBIE_RANK_SRCS = ['push_newbie_d1_d1r2', 'push_newbie_d1_d1r3', 'push_newbie_d1_d1r4'];
const NEWBIE_D2_SRCS = ['push_newbie_d2_earn', 'push_newbie_d2_move', 'push_newbie_d2_close'];
const GATE_PURCHASE_SRCS = ['hard_gate', 'hard_gate_all', 'hard_gate_onestock', 'first_run', 'day0', 'reoffer', 'reverse24', 'gate_first', 'ad_nofill', 'dash_gate', 'value_wall', 'trial_expired'];
const CODE_PURCHASE_SRCS = [...GATE_PURCHASE_SRCS.map(src => src + '_code'),
  'settings_code', 'wl_limit_code', 'wl_upsell_code', 'wl_paywall_code', 'daily_open_code', 'trial_announce_code', 'coupon_code'];
const BUY_STAGES = ['buy_ok', 'buy_cancel', 'buy_err'];
const DAY0_ROUTES = ['detail_timer', 'detail_leave', 'dashboard', 'resume', 'no_stock_timer'];
const DAY0_WHY = { d0_off: '꺼짐', d0_pro: 'PRO·광고 이용·결제 중', d0_seen: '이미 봄·저장 불가', d0_sheet: '시트 대기', d0_bg: '백그라운드 대기', d0_nocard: '카드 없음', d0_trial: '체험 확인 불가' };
const S1_RESULTS = { s1_start: '판정', s1_shown: '보임', s1_pro: 'PRO', s1_pending: '결제 중', s1_noiap: '결제 불가', s1_status: '권한 미확인',
  s1_nooffer: '상품 없음', s1_no_trial: '7일 체험 미확인', s1_timeout: '시간 초과', s1_error: '준비 오류', s1_adpass: '광고 이용 중' };
const TRIAL_ROUTES = ['trial_watchlist', 'trial_other', 'trial_already'];
const TRIAL_DROPS = { tsd_own_unknown: '본인 구매 미확인', tsd_own_shared: '가족 공유', tsd_sandbox: '시험 구매', tsd_product: '상품 불일치', tsd_time: '시각 불일치', tsd_store: '다른 스토어', tsd_pass_unknown: 'Play 소유 미상(제외 아님)' };
const RESTORE_TRIAL_SRCS = ['hg_restore_none', 'hg_restore_focus', 'hg_restore_cta'];
const SRCS = [...Object.keys(S1_RESULTS), ...TRIAL_ROUTES, ...Object.keys(TRIAL_DROPS), 'settings', 'value_wall', 'ad_modal', 'dash_gate', 'wl_limit', 'wl_upsell', 'wl_paywall', 'preview', 'other', 'push_newbie_d1', ...NEWBIE_RANK_SRCS, 'push_newbie_d2', ...NEWBIE_D2_SRCS, 'push_morning', 'push_morning_mine', 'push_morning_control', 'push_morning_pop', 'push_morning_popctl', 'push_closing', 'push_closing_why', 'push_closing_control', 'push_weekly', 'push_night', 'push_year', 'push_event', 'push_earn', 'push_sig_wall', 'push_sig_pain', 'push_sig_dark', 'push_sig_oi', 'push_sig_earn', 'push_sig_why', 'push_sig_price', ...VIEW_SCREENS, 'app', 'wl_ai', 'today_picks', 'today_page', 'news_page', 'onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert', 'onb_n1', 'onb_n2', 'onb_n3', 'onb_loud', 'onb_loudno', 'onb_allow', 'onb_deny', 'onb_quiet', 'onb_ai', 'onb_noai', 'onb_earn', 'onb_lko', 'onb_len', 'onb_lja', 'onb_lrep', 'onb_lwhy', 'onb_smp', 'onb_smptap', 'onb_dflt', 'onb_dkeep', 'onb_dedit', 'trial_notice', 'paid_renewoff', 'trial_off', 'trial_off_early', 'push_trial', 'push_trial_d1', 'push_trial_d3', 'push_trial_d5', 'push_trial_d6', 'push_comeback', 'push_announce', 'push_bf', 'promo_on', 'promo_off', 'pa_ko', 'pa_en', 'pa_ja', 'pa2_ko', 'pa2_en', 'pa2_ja', 'trial_expired', 'trial_expired_offer', 'codeuser_week', 'gate_exit_offer', 'po_off', 'po_error', 'po_nosnap', 'po_notrial', 'po_period', 'po_cantbuy', 'po_state', 'po_nooffer', 'po_held', 'gate_first', 'ad_nofill', ...ONE_STOCK_WHY, 'hard_gate_onestock', 'card', 'self', 'hard_gate', 'hard_gate_all', 'hg_entitled', 'hg_mark', 'hg_noiap', 'hg_status', 'hg_nooffer', 'hg_timeout', 'hg_error', 'hg_ready', 'hg_stale', 'hg_st_restart', 'hg_st_late', 'hg_st_leave_lt1', 'hg_st_leave_1to3', 'hg_st_leave_3p', 'hg_st_held', ...HG_ALL_DIAG, ...Object.keys(HG_UNOPENED), ...HG_CONFIG_SRCS, ...HG_TIMINGS, ...HG_SKIP_REASONS, ...HG_RUN_SRCS, ...HG_RECOVER_SRCS, 'first_run', ...CODE_PURCHASE_SRCS, 'reoffer', 'reverse24', 'day0', ...Object.keys(DAY0_WHY), ...RESTORE_TRIAL_SRCS, 'code_miss', ...Object.keys(CODE_MISS_WHY), 'cm_inline', 'cm_inline_cta', 'cm_back', 'cm_touch', 'trial_announce', 'tpush_ai', 'tpush_day1', 'rw_more', 'rw_open', 'rw_cta', 'rw_buy', 'fr_try', 'fr_late', 'fr_pro', 'fr_seen', 'fr_noiap', 'fr_noelig', 'fr_unk', 'fr_nooffer', 'fr_wait', 'fr_chk', 'fr_busy', 'rv_yes', 'rv_no', 'rv_day', 'rv_run', 'rv_watch', 'rv_ai', 'rv_intel', 'rv_earn', 'rv_push', 'rv_pro', 'rv_modal', 'rv_ad', 'rv_gift', 'rv_hidden', 'rv_today', 'rv_gone', 'rv_noplug', 'bf_sheet', 'bf_line', 'bf_sy', 'bf_sm', 'daily_open', 'warm_bf', 'warm_bf_plans', 'warm_bf_m', 'warm_bf_pm', 'warm_bf_reg', 'bf_pw', 'wb_try', 'wb_ok', 'wb_off', 'wb_noinfo', 'wb_nopro', 'wb_store', 'wb_period', 'wb_renew', 'wb_family', 'wb_paid', 'wb_exp', 'wb_prod', 'wb_noprice', 'wb_late', 'bf_and', 'bf_and_line', 'bf_and_y', 'bf_and_m', 'warm_bf_and', 'warm_bf_and_y', 'warm_bf_and_m', 'bf_and_reg', 'bf_and_noopt', ...HG_OPTIONS, 'trial_off_bf', 'tk_bf', 'tk_bf_m', 'tk_u0', 'tk_u2', 'tk_u5', ...Object.keys(GATE_ASK_REASONS)];
// ★11/20 스토어 평점 요청(rv_*) — 순간·못 부른 이유(lib/app/reviewBeacon). 구매 퍼널이 아니라 아래 «스토어 평점 요청» 칸에서 따로
const RV_STAGES = ['rv_cap', 'rv_ask', 'rv_block', 'rv_why'];
const RV_MOMENTS = ['rv_day', 'rv_run', 'rv_watch', 'rv_ai', 'rv_intel', 'rv_earn', 'rv_push', 'rv_pro'];
const RV_WHYS = ['rv_modal', 'rv_ad', 'rv_gift', 'rv_hidden', 'rv_today', 'rv_gone', 'rv_noplug'];
const RV_SRCS = ['rv_yes', 'rv_no', ...RV_MOMENTS, ...RV_WHYS];
const RV_KO = {
  rv_day: '사용일 2·7번째', rv_run: '앱 실행 3·4·10번째', rv_watch: '내 종목 담기 2번째', rv_ai: '✦AI 한 줄 2번째', rv_intel: '인텔 열람 2·7번째',
  rv_earn: '실적(발표 완료 행·범위 안 반응)', rv_push: '가치 알림 탭', rv_pro: 'PRO 결제·체험 성공',
  rv_modal: '시트·페이월 떠 있음', rv_ad: '광고 중·직후', rv_gift: '선물 안내 직후', rv_hidden: '앱이 뒤로 감', rv_today: '오늘 다른 순간이 이미 물음', rv_gone: '화면 이동·취소', rv_noplug: '플러그인 없음',
};
// 푸시 탭·앱 활성(2026-10-12)은 구독 퍼널이 아니다 — 이 표에서 빼고 scripts/mkt-push.js 가 따로 보여 준다
const ONB_STAGES = ['onb_show', 'onb_done', 'onb_skip', 'onb_pick', 'onb_perm', 'onb_card', 'onb_nudge', 'onb_pin', 'onb_tap', 'onb_check', 'onb_hide', 'onb_back'];   // onb_back = 안드 뒤로 가기 막음(11/22) · onb_nudge = 법적 고지 회색 [계속] 누름(11/17) · onb_pin = 고정 체크 줄 보임(11/19) · onb_tap·onb_check·onb_hide = 법적 고지 진단(11/20)
const ONB_SRCS = ['onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert', 'onb_n1', 'onb_n2', 'onb_n3', 'onb_allow', 'onb_deny', 'onb_ai', 'onb_noai', 'onb_earn', 'onb_lko', 'onb_len', 'onb_lja', 'onb_lrep', 'onb_lwhy', 'onb_smp', 'onb_smptap', 'onb_dflt', 'onb_dkeep', 'onb_dedit'];
const TRIAL_STAGES = ['trial_notice_show', 'trial_notice_manage', 'trial_notice_snooze'];
const TRIAL_OFF_STAGES = ['trial_off_show', 'trial_off_manage', 'trial_off_close', 'trial_off_expired', 'trial_off_plans'];
const TRIAL_PUSH_STAGES = ['trial_push_shown', 'trial_push_accept', 'trial_push_os_granted', 'trial_push_os_denied', 'trial_push_dismiss'];   // ★11/18 체험자 알림 다시 묻기(출처 tpush_ai·tpush_day1)
const TRIAL_PUSH_SRCS = ['tpush_ai', 'tpush_day1'];
const PROMO_ASK_STAGES = ['promo_ask_show', 'promo_ask_yes', 'promo_ask_no'];   // ★11/27 혜택·할인 알림 동의 한 번 묻기(출처 pa_*·pa2_* — 언어·회차)
const PROMO_ASK_SRCS = ['pa_ko', 'pa_en', 'pa_ja', 'pa2_ko', 'pa2_en', 'pa2_ja'];
const HG_SKIPS = { hg_noiap: '결제 불가', hg_status: '권한 미확인', hg_nooffer: '구매 가능 상품 없음', hg_timeout: '판정 시간 초과', hg_error: '판정 오류' };
const HG_DIAG = { hg_mark: '신규 표식', ...HG_SKIPS };
const HG_ALL_SKIPS = { hg_entitled: 'PRO·결제 진행 중', ...HG_SKIPS, hg_st_held: '앞선 시트 열림', hg_stale: '판정 중 이탈·마감 초과(12/20~22)',
  hg_st_restart: '판정 교체·화면 종료(12/23~)', hg_st_late: '준비 늦음', hg_st_leave_lt1: '1초 전 떠남', hg_st_leave_1to3: '1~3초에 떠남', hg_st_leave_3p: '3초 뒤 떠남' };
const FR_SRCS = ['fr_try', 'fr_late', 'fr_pro', 'fr_seen', 'fr_noiap', 'fr_noelig', 'fr_unk', 'fr_nooffer', 'fr_wait', 'fr_chk', 'fr_busy'];   // ★11/20 첫 실행 체험 페이월 판정(fr_judge 전용)
const FR_KO = { fr_pro: 'PRO(코드 포함)·결제 중', fr_seen: '이미 봄·저장소 막힘', fr_noiap: '결제 불가', fr_noelig: '체험 자격 없음(확정)', fr_unk: '자격 끝내 모름', fr_nooffer: '오퍼링 없음', fr_wait: 'PRO 상태 못 받음', fr_chk: '스토어 재조회 실패', fr_busy: '다른 시트·페이월과 겹침' };
const WB_SRCS = ['wb_try', 'wb_ok', 'wb_off', 'wb_noinfo', 'wb_nopro', 'wb_store', 'wb_period', 'wb_renew', 'wb_family', 'wb_paid', 'wb_exp', 'wb_prod', 'wb_noprice', 'wb_late'];   // ★11/26 웜 블프 카드 준비 결과(wb_why 전용)
const WB_KO = { wb_off: '스위치 꺼짐·못 읽음', wb_noinfo: '고객 정보 못 읽음(캐시 비우기·조회 실패·3초 초과)', wb_nopro: 'PRO 권한 없음', wb_store: 'App Store 아님', wb_period: '체험(TRIAL) 아님', wb_renew: '자동 갱신 켜짐', wb_family: '가족 공유', wb_paid: '일회성 구매 기록', wb_exp: '끝나는 날 40일 밖·지남', wb_prod: '월간·연간 상품 아님', wb_noprice: '스토어 정가 못 받음', wb_late: '요금제 탭 3.5초 초과(정가 페이월로)' };
const CANCEL_REASON_STAGES = ['cancel_reason:show', 'cancel_reason:skip', 'cancel_reason:price', 'cancel_reason:not_used', 'cancel_reason:missing_feature', 'cancel_reason:other_app', 'cancel_reason:other'];
const TRIAL_PLAN_STAGES = ['trial_default_annual', 'trial_default_monthly', 'trial_cta_annual', 'trial_cta_monthly'];
const NON_FUNNEL_STAGES = new Set(['s1_offer_reach', 'reverse24_assign', 'reverse24_start', 'close', 'native_open', 'play_trial', 'return2_enrolled', 'return2_open_72h', 'hg_ios_trial', 'hg_ios_plain', ...CTA_VISIBILITY, 'first_act', ...ONE_STOCK_STAGES, ...PREPAID_STAGES, 'prepaid_skip', 'cancel_country', ...PLAY_RETRY_STAGES, ...SHOCK_STAGES, ...WHY_STAGES, ...WHY_BOARD_STAGES, ...YEAR_CARD_STAGES, ...WIDGET_STAGES, 'avgcalc_open', 'gate_value_shown', 'hg_offer_at_open', ...HG_SHOWN, ...HG_CANCEL, ...HG_AD_PASS, 'trial_start_route', 'trial_start_drop', 'hg_all_check', 'hg_all_skip', 'hg_all_diag', ...HG_ALL_CTA, ...GATE_ASK_STAGES, ...TRIAL_STAGES, ...TRIAL_OFF_STAGES, ...TRIAL_PUSH_STAGES, ...TRIAL_PLAN_STAGES, ...PROMO_ASK_STAGES, ...CANCEL_REASON_STAGES, ...PRICE_OFFER_STAGES, 'price_offer_skip', ...PAID_OFF_STAGES, ...ANNUAL_SW_STAGES, ...BILL_FIX_STAGES, 'push_open', 'view', 'active', 'ai_seen', 'ai_tap', ...ONB_STAGES, ...RV_STAGES, 'tk_use', 'fr_judge', 'wb_why', 'reward_ok', 'rw_then']);   // fr_judge·reward_ok 는 아래 «첫 실행 체험 페이월 도달»·«광고 잠금해제» 칸에서 따로   // ai_* = «내 종목» AI 한 줄(2026-10-12) — 구독 퍼널 아님
// ★11/11 'trial_off' 는 표에 남긴다 — 체험 종료 안내가 연 페이월의 open·cta·buy_* 가 이 출처로 온다(안내 자체 단계는 NON_FUNNEL_STAGES 로 빠진다)
const NON_FUNNEL_SRCS = new Set([...Object.keys(GATE_ASK_REASONS), ...HG_ALL_DIAG, 'hg_ready', ...Object.keys(HG_ALL_SKIPS), ...TRIAL_ROUTES, ...Object.keys(TRIAL_DROPS), ...Object.keys(S1_RESULTS), 'paid_renewoff', ...Object.keys(DAY0_WHY), ...HG_TIMINGS, ...RESTORE_TRIAL_SRCS, ...Object.keys(CODE_MISS_WHY), 'cm_inline', 'cm_inline_cta', 'cm_back', 'cm_touch', 'card', 'self', ...ONE_STOCK_WHY, ...VIEW_SCREENS, ...Object.keys(HG_UNOPENED), ...HG_CONFIG_SRCS, ...HG_SKIP_REASONS, ...HG_RUN_SRCS, ...HG_RECOVER_SRCS, 'hg_entitled', ...HG_OPTIONS, ...TRIAL_PUSH_SRCS, ...FR_SRCS, ...Object.keys(HG_DIAG), 'tk_u0', 'tk_u2', 'tk_u5', ...PROMO_ASK_SRCS, ...WB_SRCS, ...RV_SRCS, 'rw_more', 'rw_open', 'rw_cta', 'rw_buy', 'trial_notice', 'push_trial', 'push_trial_d1', 'push_trial_d3', 'push_trial_d5', 'push_trial_d6', 'push_announce', 'push_bf', 'promo_on', 'promo_off', 'push_newbie_d1', ...NEWBIE_RANK_SRCS, 'push_newbie_d2', ...NEWBIE_D2_SRCS, 'push_morning', 'push_morning_mine', 'push_morning_control', 'push_morning_pop', 'push_morning_popctl', 'push_closing', 'push_closing_why', 'push_closing_control', 'push_weekly', 'push_night', 'push_year', 'push_event', 'push_earn', 'push_sig_wall', 'push_sig_pain', 'push_sig_dark', 'push_sig_oi', 'push_sig_earn', 'push_sig_why', 'push_sig_price', 'app', 'wl_ai', 'today_picks', 'today_page', 'news_page', ...ONB_SRCS]);
const TABLE_STAGES = STAGES.filter((st) => !NON_FUNNEL_STAGES.has(st));
const TABLE_SRCS = SRCS.filter((s) => !NON_FUNNEL_SRCS.has(s));
const PLATS = ['ios', 'android', 'web'];
const WEB_PROBE_LAST_ET = '2026-11-20';   // ★11/24 이 날까지 web onb_* 는 대부분 자체 점검기 UA(signum-integrity-probe) — funnel-hit 봇 필터 e6c45fa42 가 그 뒤를 막았다
const REF_APPS = ['sg', 'uc', 'wim'];
const SRC_KO = {
  code_miss: '코드 실패 → 체험',
  hard_gate_onestock: '종목 1개 무료 관문', hard_gate: '신규 설치 관문', hard_gate_all: '기존 사용자 관문',
  settings: '설정', value_wall: '가치 벽', ad_modal: '광고 창', dash_gate: '대시보드 게이트', wl_limit: '내 종목 한도',
  wl_upsell: '내 종목 PRO 안내', wl_paywall: '내 종목→페이월', preview: '프리뷰', other: '기타',
  push_morning: '푸시 모닝', push_closing: '푸시 마감', push_sig_wall: '신호 푸시 콜월', push_sig_pain: '신호 푸시 맥스페인', push_sig_dark: '신호 푸시 다크풀', push_sig_oi: '신호 푸시 미결제약정', push_sig_earn: '신호 푸시 실적D-1', push_sig_why: '신호 푸시 등락 이유', push_sig_price: '신호 푸시 PRO 가격 레벨', app: '앱 활성', wl_ai: '내 종목 AI 한 줄', today_picks: '오늘 볼 것 카드', today_page: '오늘 볼 것 전체 페이지', news_page: '뉴스 펄스 전체 페이지', gate_first: '게이트 하루 첫 탭', ad_nofill: '광고 없음→페이월', first_run: '첫 실행 체험 페이월', day0: 'day0', reoffer: '7일 체험 재제안', trial_announce: '기존 사용자 체험 안내', daily_open: '하루 첫 실행 페이월',
  warm_bf: '웜 블프 카드(자동)', warm_bf_plans: '웜 블프 카드(체험 안내 요금제 탭)', warm_bf_m: '웜 블프 월간 단추(자동)', warm_bf_pm: '웜 블프 월간 단추(요금제 탭)', warm_bf_reg: '웜 카드→정가 페이월', bf_pw: '정가 페이월 블프 연간 카드',
  bf_and: '안드 블프 시트(자동)', bf_and_line: '안드 블프 시트(블프 줄)', bf_and_y: '안드 블프 연간 50% 단추', bf_and_m: '안드 블프 월간 첫 달 50% 단추', warm_bf_and: '안드 웜 블프 카드', warm_bf_and_y: '안드 웜 연간 50% 단추', warm_bf_and_m: '안드 웜 월간 첫 달 50% 단추', bf_and_reg: '안드 블프→정가 페이월', bf_and_noopt: '안드 블프 오퍼 없음(기기)',
  tk_bf: '갱신 끈 체험 안내 안 블프(연간 단추)', tk_bf_m: '갱신 끈 체험 안내 안 블프(월간 단추)', trial_off_bf: '블프 이어가기 1회 시트',
};
const ONB_SRC_KO = {
  onb_legal: '1 법적 고지', onb_value: '2 가치(종목 고르기)', onb_notif: '3 알림', onb_oldalert: '옛 흐름 2/2 알림',
  onb_n1: '1개', onb_n2: '2개', onb_n3: '3개', onb_allow: '허용', onb_deny: '거절', onb_quiet: '조용히 배달', onb_ai: 'AI 한 줄 있었음', onb_noai: 'AI 한 줄 없었음', onb_earn: '실적 임박 줄 있었음',
};
const CODE_KO = {
  rc0: '알 수 없음', rc2: '스토어 문제', rc3: '결제 불가 기기', rc4: '잘못된 구매', rc5: '상품 없음', rc6: '이미 구매',
  rc10: '네트워크', rc11: '자격 오류(Play 서비스 계정 등)', rc12: '백엔드 응답 이상', rc15: '이미 진행 중', rc16: '백엔드 오류',
  rc20: '결제 대기', rc23: '설정 오류', rc35: '오프라인', iap: '이 기기에서 구매 불가', nooffer: '스토어 가격 없음',
  noent: '결제됐는데 권한 미반영', x: '분류 불가',
};

const ROOT = path.join(__dirname, '..');
const BASE = 'http://52.23.98.13:8081'; // mkt-clicks.js 와 같은 EC2 레디스 프록시
const etDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function proxyKey() {
  let k = (process.env.EC2_REDIS_PROXY_KEY || '').trim(); // 작업트리(.env.local 없음)에서 돌릴 때
  if (!k) { try { k = (fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/^EC2_REDIS_PROXY_KEY=(.+)$/m) || [])[1]?.trim() || ''; } catch { /* 없음 */ } }
  if (!k) { console.error('.env.local 에 EC2_REDIS_PROXY_KEY 가 없다.'); process.exit(1); }
  return k;
}

/** /mget 을 120개씩 — 못 읽은 묶음은 null 로 두고 «못 쟀다»를 따로 센다(0 과 구분). */
async function mget(keys, KEY, miss) {
  const out = [];
  for (let i = 0; i < keys.length; i += 120) {
    const chunk = keys.slice(i, i + 120);
    let res = null;
    for (let t = 0; t < 3 && !res; t++) {
      try {
        const r = await fetch(`${BASE}/mget?keys=${chunk.map(encodeURIComponent).join(',')}`, { headers: { Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (Array.isArray(j?.results) && j.results.length === chunk.length) res = j.results;
      } catch { await new Promise((z) => setTimeout(z, 300 * (t + 1))); }
    }
    if (!res) { miss.n += chunk.length; res = chunk.map(() => null); }
    out.push(...res);
  }
  return out;
}

/** 클릭 태그 전체 — mkt-clicks-platform.js 와 같은 합집합(channels.json id·tag + 클릭 캐시 + 사이트 태그). */
function allTags() {
  const out = new Set(['home', 'seo', 'seo_sg', 'seo_uc', 'seo_wim', 'seo_darkpool', 'share', 'reddit_bio', 'quora_bio', 'x_reply', 'github_profile', 'bluesky_bio']);
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, '.agent/marketing/channels.json'), 'utf8'));
    for (const c of (Array.isArray(raw) ? raw : raw.channels || [])) for (const t of [c.id, c.tag]) if (/^[a-z0-9_]{1,40}$/.test(t || '')) out.add(t);
  } catch { /* 채널표 없음 */ }
  try {
    const txt = fs.readFileSync(path.join(ROOT, '.agent/marketing/clicks-cache.json'), 'utf8');
    for (const m of txt.matchAll(/"([a-z0-9_]{2,24})"/g)) if (!/^\d/.test(m[1])) out.add(m[1]);
  } catch { /* 캐시 없음 */ }
  return [...out];
}

const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);

async function gateReceiptRow(ns, dates, readKeys) {
  const keys = ['gate_value_shown', 'cta'].flatMap(stage =>
    ['hard_gate', 'hard_gate_all', 'first_run', 'day0'].flatMap(src =>
      ['ios', 'android'].flatMap(platform => dates.map(day => `${ns}:${stage}:${src}:${platform}:${day}:rcpt:1`))));
  const miss = { n: 0 };
  const values = await readKeys(keys, miss);
  const total = list => list.reduce((n, v) => n + (Number(v) || 0), 0);
  const shown = total(values.slice(0, keys.length / 2)), taps = total(values.slice(keys.length / 2));
  return `관문 영수증 줄 보임 → 버튼 | ${miss.n ? '미조회' : `${shown} → ${taps} (${pct(taps, shown)})`}`;
}

async function paywallCtaRows(ns, dates, readKeys) {
  const rows = [];
  for (const src of ['first_run', 'hard_gate', 'hard_gate_all', 'day0', 'reoffer']) for (const platform of ['ios', 'android']) {
    const keys = [
      ...CTA_VISIBILITY.flatMap(stage => dates.map(day => `${ns}:${stage}:${src}:${platform}:${day}`)),
      ...FIRST_ACTIONS.flatMap(action => dates.map(day => `${ns}:first_act:${src}:${platform}:${day}:act:${action}`)),
    ];
    const miss = { n: 0 };
    const values = await readKeys(keys, miss);
    const total = i => values.slice(i * dates.length, (i + 1) * dates.length).reduce((sum, value) => sum + (Number(value) || 0), 0);
    const seen = CTA_VISIBILITY.map((_, i) => total(i)).join('/');
    const actions = FIRST_ACTIONS.map((action, i) => `${action} ${total(CTA_VISIBILITY.length + i)}`).join(' · ');
    rows.push(`${SRC_KO[src]} · ${platform} | ${miss.n ? '미조회' : `${seen} | ${actions}`}`);
  }
  return rows;
}

const CANCEL_COUNTRIES = ['IN', 'US', 'KR', 'JP', 'ID', 'PH', 'BR', 'GB', 'DE', 'VN', 'PK', 'BD', 'NG', 'EG', 'TR', 'MX', 'CA', 'AU', 'other', 'xx'];
const PREPAID_REASONS = ['not_in', 'error', 'no_offering', 'no_package', 'mismatch'];

async function androidCancelRows(ns, dates, readKeys, miss) {
  async function row(title, buckets, keyFor) {
    const keys = buckets.flatMap(bucket => dates.map(day => keyFor(day, bucket)));
    const before = miss.n;
    const values = await readKeys(keys, miss);
    if (miss.n > before) return title + ': 미조회';
    // Days before the 12/8 instrumentation have no keys at all: say so instead of printing zeros.
    if (values.every(value => value == null)) return title + ': 기록 없음(12/8 계측 전이거나 해당 없음)';
    const counts = buckets.map((bucket, i) => {
      const total = values.slice(i * dates.length, (i + 1) * dates.length).reduce((sum, value) => sum + (Number(value) || 0), 0);
      return bucket + ' ' + total;
    });
    return title + ': ' + counts.join(' · ');
  }
  return [
    await row('안드 결제창 취소 국가', CANCEL_COUNTRIES, (day, country) => `${ns}:buy_cancel:android:${day}:country:${country}`),
    await row('인도 선불 미노출 이유', PREPAID_REASONS, (day, reason) => {
      const stage = ['not_in', 'error'].includes(reason) ? 'prepaid_skip' : 'prepaid_hidden_mismatch';
      return `${ns}:${stage}:android:${day}:reason:${reason}`;
    }),
  ];
}

async function trialRouteRow(ns, dates, readKeys, miss) {
  const title = '체험 시작 후 내 종목 (도달/미도달/이미 내 종목)';
  const before = miss.n;
  const platforms = ['ios', 'android'];
  const keys = platforms.flatMap(p => TRIAL_ROUTES.flatMap(src => dates.map(d => `${ns}:trial_start_route:${src}:${p}:${d}`)));
  const values = await readKeys(keys, miss);
  if (miss.n > before) return title + '  미조회';
  if (values.every(v => v == null)) return title + '  기록 없음';
  const count = i => values.slice(i * dates.length, (i + 1) * dates.length).reduce((n, v) => n + Number(v || 0), 0);
  return title + '  ' + platforms.map((p, i) => p + ' ' + TRIAL_ROUTES.map((_, j) => count(i * TRIAL_ROUTES.length + j)).join('/')).join(' · ');
}

// 체험 권한은 왔는데 위 줄에서 세지 않은 까닭(구매당 1회, 12/24 배포 뒤부터)
async function trialDropRow(ns, dates, readKeys, miss) {
  const title = '체험 신호 제외 까닭';
  const before = miss.n;
  const platforms = ['ios', 'android'], reasons = Object.entries(TRIAL_DROPS);
  const keys = platforms.flatMap(p => reasons.flatMap(([src]) => dates.map(d => `${ns}:trial_start_drop:${src}:${p}:${d}`)));
  const values = await readKeys(keys, miss);
  if (miss.n > before) return title + '  미조회';
  if (values.every(v => v == null)) return title + '  기록 없음';
  const count = i => values.slice(i * dates.length, (i + 1) * dates.length).reduce((n, v) => n + Number(v || 0), 0);
  return title + '  ' + platforms.map((p, i) => p + ' ' + reasons.map(([, label], j) => `${label} ${count(i * reasons.length + j)}`).join('/')).join(' · ');
}

async function restoreTrialRow(ns, dates, readKeys, miss) {
  const title = 'iOS 신규 정규 관문';
  const before = miss.n;
  const keys = RESTORE_TRIAL_SRCS.flatMap(src => dates.map(day => `${ns}:fr_judge:${src}:ios:${day}`));
  const values = await readKeys(keys, miss);
  if (miss.n > before) return title + '  미조회';
  const totals = RESTORE_TRIAL_SRCS.map((_, i) => values.slice(i * dates.length, (i + 1) * dates.length)
    .reduce((sum, n) => sum + (Number(n) || 0), 0));
  return `${title}  복원 없음 ${totals[0]} → 초점 복귀 ${totals[1]} → 체험 버튼 ${totals[2]}`;
}

async function playRetryRow(ns, dates, readKeys, miss) {
  const title = '안드 취소 사유·재시도';
  const before = miss.n;
  const reasons = ['payment', 'price', 'more', 'other'];
  const byReason = PLAY_RETRY_STAGES.slice(1);
  const gates = ['hard_gate', 'hard_gate_all'];
  const sources = [...gates, ...PLAY_RETRY_MORE_SRCS];
  const keys = reasons.flatMap((reason, i) => (i < 2 ? byReason : ['play_cancel_reason'])
    .flatMap(stage => dates.map(day => `${ns}:${stage}:android:${day}:reason:${reason}`)));
  const offset = keys.length / dates.length;
  keys.push(...sources.flatMap(src => PLAY_RETRY_STAGES.flatMap(stage =>
    dates.map(day => `${ns}:${stage}:${src}:android:${day}`))));
  const values = await readKeys(keys, miss);
  if (miss.n > before) return title + '  미조회';
  if (values.every(v => v == null)) return title + '  기록 없음';
  const count = i => values.slice(i * dates.length, (i + 1) * dates.length).reduce((n, v) => n + Number(v || 0), 0);
  const group = start => byReason.map((_, i) => count(start + i)).join('/');
  const totals = sources.map((_, index) => PLAY_RETRY_STAGES.map((_, i) =>
    count(offset + index * PLAY_RETRY_STAGES.length + i)));
  const rows = gates.map((src, index) =>
    `안드 ${src === 'hard_gate' ? '신규' : '기존'} 관문 재시도 (노출/선택/CTA/성공/취소)  ${totals[index].join('/')}`);
  const more = totals.slice(gates.length);
  const sum = PLAY_RETRY_STAGES.map((_, i) => more.reduce((n, counts) => n + counts[i], 0));
  rows.push(`안드 관문 밖 재시도 (노출/선택/CTA/성공/취소)  ${sum.join('/')}`);
  more.forEach((counts, i) => {
    if (counts.some(Boolean)) rows.push(`     ${SRC_KO[PLAY_RETRY_MORE_SRCS[i]]}  ${counts.join('/')}`);
  });
  return [`${title} 전체 (선택/CTA/성공/취소)  결제 수단 ${group(0)} · 가격 ${group(4)} · 더 사용 ${count(8)} · 기타/닫기 ${count(9)}`,
    ...rows].join('\n');
}

async function playNoticeRows(ns, dates, readKeys, miss) {
  const detailTitle = '안드 결제창 취소 세부 (플랜/체험/통화/언어 · 취소/성공)';
  const armTitle = '결제 수단 예고 실험 (노출/CTA/성공/취소/오류)';
  const beforeDetail = miss.n;
  const results = ['buy_cancel', 'buy_ok'];
  const plans = ['monthly', 'annual', 'lifetime'];
  const detailKeys = results.flatMap(stage => plans.flatMap(plan => dates.map(day => `${ns}:${stage}:android:${day}:purchase:${plan}`)));
  const detailValues = await readKeys(detailKeys, miss);
  const totals = new Map();
  for (const [i, values] of detailValues.entries()) {
    const stageIndex = Math.floor(i / (dates.length * plans.length));
    const plan = plans[Math.floor(i / dates.length) % plans.length];
    for (const [field, value] of Object.entries(values || {})) {
      const key = plan + '|' + field;
      const pair = totals.get(key) || [0, 0];
      pair[stageIndex] += Number(value) || 0;
      totals.set(key, pair);
    }
  }
  const detail = [...totals.keys()].sort().map(field => field.replaceAll('|', '/') + ' ' + totals.get(field).join('/'));
  const detailRow = detailTitle + '  ' + (miss.n > beforeDetail ? '미조회' : detail.join(' · ') || '기록 없음');
  const arms = ['c', 't'];
  const stages = ['open', 'cta', 'buy_ok', 'buy_cancel', 'buy_err'];
  const beforeArm = miss.n;
  const armKeys = arms.flatMap(arm => stages.flatMap(stage => dates.map(day => `${ns}:playnotice:${stage}:${arm}:${day}`)));
  const armValues = await readKeys(armKeys, miss);
  const groups = arms.map((arm, i) => arm + ' ' + stages.map((_, j) => {
    const start = (i * stages.length + j) * dates.length;
    return armValues.slice(start, start + dates.length).reduce((sum, n) => sum + Number(n || 0), 0);
  }).join('/'));
  return [detailRow, armTitle + '  ' + (miss.n > beforeArm ? '미조회' : armValues.every(v => v == null) ? '기록 없음' : groups.join(' · '))];
}

// 안드 결제창 결과를 나라 대신 스토어 통화로 가른다(광고·판매 대상 나라의 통화). USD·EUR 는 대상 밖 나라에도 쓰인다.
const PAY_CURRENCIES = ['USD', 'KRW', 'JPY', 'CAD', 'AUD', 'GBP', 'EUR'];
// useProStatus.purchaseOffer 로 결제하는 출처 — 표시 기록에는 정가와 같은 trial=0 으로 쌓인다(codeuser_week 는 7일 무료라 1).
// trial_off 의 buy_* 에는 그 안내가 연 정가 결제도 섞여, 할인 전용 단계(price_offer_*)로 센다.
const DISCOUNT_STAGE = { buy_ok: 'price_offer_success', buy_cancel: 'price_offer_cancel', buy_err: 'price_offer_error' };
const DISCOUNT_SRCS = ['trial_off', 'trial_expired_offer', 'gate_exit_offer', 'bf_and_y', 'bf_and_m', 'warm_bf_and_y', 'warm_bf_and_m'];
async function payMarketRows(ns, dates, readKeys, miss) {
  const marketTitle = '안드 결제창 결과 · 결제 시장(' + PAY_CURRENCIES.join('·') + ')/그 외/통화 미상 (성공/취소/오류)';
  const offerTitle = '안드 결제창 결과 · 화면에 보인 조건 (성공/취소/오류)';
  const before = miss.n;
  const plans = ['monthly', 'annual', 'lifetime'];
  const detailKeys = BUY_STAGES.flatMap(st => plans.flatMap(plan => dates.map(day => `${ns}:${st}:android:${day}:purchase:${plan}`)));
  const discountKeys = BUY_STAGES.flatMap(st => DISCOUNT_SRCS.flatMap(src => dates.map(day => `${ns}:${src === 'trial_off' ? DISCOUNT_STAGE[st] : st}:${src}:android:${day}`)));
  const values = await readKeys([...detailKeys, ...discountKeys], miss);
  if (miss.n > before) return [marketTitle + '  미조회', offerTitle + '  미조회'];
  const market = { pay: [0, 0, 0], other: [0, 0, 0], xx: [0, 0, 0] }, trial = [0, 0, 0], full = [0, 0, 0], discount = [0, 0, 0];
  detailKeys.forEach((_, i) => {
    const st = Math.floor(i / (plans.length * dates.length));
    for (const [field, value] of Object.entries(values[i] || {})) {
      const [free, currency] = field.split('|'), n = Number(value) || 0;
      market[currency === 'xx' ? 'xx' : PAY_CURRENCIES.includes(currency) ? 'pay' : 'other'][st] += n;
      (free === '1' ? trial : full)[st] += n;
    }
  });
  discountKeys.forEach((_, i) => {
    discount[Math.floor(i / (DISCOUNT_SRCS.length * dates.length))] += Number(values[detailKeys.length + i]) || 0;
  });
  const tries = counts => counts.reduce((sum, n) => sum + n, 0);
  if (!tries([...market.pay, ...market.other, ...market.xx])) return [marketTitle + '  기록 없음', offerTitle + '  기록 없음'];
  const cell = (label, counts) => `${label} ${counts.join('/')} (${tries(counts)}번 중 ${counts[0]})`;
  const regular = full.map((n, i) => n - discount[i]);
  return [
    marketTitle + '  ' + [cell('결제 시장', market.pay), cell('그 외', market.other), cell('미상', market.xx)].join(' · '),
    // 두 기록은 따로 쌓여 어긋날 수 있다 — 음수를 0 으로 감추지 않는다.
    offerTitle + '  ' + [cell('7일 체험', trial), cell('할인', discount),
      regular.some(n => n < 0) ? `정가 구분 불가(체험 아님 ${full.join('/')} < 할인)` : cell('정가', regular)].join(' · '),
  ];
}

// 기존 법적 고지 비콘의 ET 날짜와 출처를 그대로 쓴다. 떠남·마침은 각각 첫 발생 시점이다.
async function androidFirstOpenRow(ns, dates, readKeys, miss) {
  const keys = dates.flatMap(day => [
    `${ns}:native_open:app:android:${day}:v`, `${ns}:fr_judge:hg_mark:android:${day}:v`,
  ]);
  const missing = { n: 0 };
  const tables = await readKeys(keys, missing);
  miss.n += missing.n;
  const label = '안드 native_open → hg_mark';
  if (missing.n) return `${label}  미조회`;
  const versions = new Map();
  tables.forEach((table, i) => {
    for (const [version, count] of Object.entries(table || {})) {
      const pair = versions.get(version) || [0, 0];
      pair[i % 2] += Number(count) || 0;
      versions.set(version, pair);
    }
  });
  const counts = [...versions.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map(v => `${v} ${versions.get(v).join('→')}`);
  // 국가별 native_open(12/12~) — 광고 캠페인 국가(EN=IN·ID, PAY=US·JP)와 대조.
  // 국가별 키는 법적 고지 국가 집계와 같은 방식(국가마다 숫자 키 하나).
  const ccMissing = { n: 0 };
  const ccValues = await readKeys(CANCEL_COUNTRIES.flatMap(c => dates.map(day => `${ns}:native_open:app:android:${day}:country:${c}`)), ccMissing);
  miss.n += ccMissing.n;
  const cc = CANCEL_COUNTRIES.map((c, i) => [c, ccValues.slice(i * dates.length, (i + 1) * dates.length).reduce((s, n) => s + (Number(n) || 0), 0)])
    .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const ccText = ccMissing.n ? '미조회' : cc.map(([c, n]) => `${c} ${n}`).join(' · ');
  return `${label}  ${counts.join(' · ') || '기록 없음'}${ccText ? `  | 국가 ${ccText}` : ''}`;
}

async function androidLegalRows(ns, dates, readKeys, miss) {
  async function pairs(title, buckets, dimension, stages, separator, days = dates) {
    if (!days.length) return title + ': 기록 없음';
    const keys = buckets.flatMap(bucket => stages.flatMap(stage =>
      days.map(day => `${ns}:${stage}:onb_legal:android:${day}:${dimension}:${bucket}`)));
    const before = miss.n;
    const values = await readKeys(keys, miss);
    if (miss.n > before) return title + ': 미조회';
    if (values.every(value => value == null)) return title + ': 기록 없음';
    const counts = [];
    for (const [i, bucket] of buckets.entries()) {
      const pair = stages.map((_, j) => {
        const from = (i * stages.length + j) * days.length;
        return values.slice(from, from + days.length).reduce((sum, value) => sum + (Number(value) || 0), 0);
      });
      if (dimension === 'elapsed' || pair.some(Boolean)) counts.push(bucket + ' ' + pair.join(separator));
    }
    return title + ': ' + counts.join(' · ');
  }
  return [
    await pairs('안드 법적 고지 국가 노출→마침→떠남', CANCEL_COUNTRIES, 'country', ['onb_show', 'onb_done', 'onb_hide'], '→'),
    // 첫 만짐 국가 집계는 ET 2026-12-18 부터 — 노출도 같은 날짜만 센다(관문 12180136).
    await pairs('안드 법적 고지 국가 노출→첫 만짐(12/18~)', CANCEL_COUNTRIES, 'country', ['onb_show', 'onb_tap'], '→', dates.filter(day => day >= '2026-12-18')),
    await pairs('안드 법적 고지 떠남/마침 시간', ['lt3', '3to10', '10to30', 'gt30'], 'elapsed', ['onb_hide', 'onb_done'], '/'),
  ];
}

// 노출은 앱을 다시 켠 같은 기기도 센다 — 재노출을 빼야 «몇 대가 통과했나»에 가깝다.
function legalFirstShowRow(shown, repeat, done) {
  const first = Math.max(0, shown - repeat);
  return `    └ 재노출 제외 통과율  ${first}→${done} (${pct(done, first)})  · 노출 ${shown} 중 재노출 ${repeat} 뺌`;
}

// buy_ok·hg_trial_start 는 시험(샌드박스) 결제도 함께 센다 — 몇 건이 시험인지 출처별로 보인다(2026-12-24 배포부터 기록).
const SANDBOX_STAGES = { buy_ok: '결제 성공', hg_trial_start: '관문 체험 시작' };
async function sandboxRow(ns, dates, readKeys, miss) {
  const title = '시험(샌드박스) 결제 — 이 표들의 숫자에 포함된 건수';
  const before = miss.n;
  const groups = Object.keys(SANDBOX_STAGES).flatMap(st => ['ios', 'android'].map(p => [st, p]));
  const values = await readKeys(groups.flatMap(([st, p]) => dates.map(day => `${ns}:sandbox:${st}:${p}:${day}`)), miss);
  if (miss.n > before) return title + '  미조회';
  const parts = groups.flatMap(([st, p], i) => {
    const srcs = {};
    for (const table of values.slice(i * dates.length, (i + 1) * dates.length)) {
      for (const [src, n] of Object.entries(table || {})) srcs[src] = (srcs[src] || 0) + (Number(n) || 0);
    }
    const list = Object.entries(srcs).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    return list.length ? [`${SANDBOX_STAGES[st]} ${p} ${list.reduce((sum, [, n]) => sum + n, 0)} (${list.map(([src, n]) => `${SRC_KO[src] || src} ${n}`).join(', ')})`] : [];
  });
  return title + '  ' + (parts.join(' · ') || '기록 없음(12/24 배포 전 기록은 구분 불가)');
}

async function return2Row(ns, dates, key, miss, now = Date.now()) {
  const cutoff = etDay(new Date(now - 72 * 3600_000));
  const mature = [...new Set(dates)].filter(day => day < cutoff);
  const label = '첫 실행 완료 후 72시간 내 두 번째 실행';
  if (!mature.length) return label + ' · 관찰 완료일 없음';
  const platforms = ['ios', 'android'];
  const keys = platforms.flatMap(p => ['return2_open_72h', 'return2_enrolled'].flatMap(st =>
    mature.map(day => `${ns}:${st}:app:${p}:${day}`)));
  const before = miss.n;
  const values = await mget(keys, key, miss);
  if (miss.n !== before) return label + ' · 미조회';
  const total = index => values.slice(index * mature.length, (index + 1) * mature.length)
    .reduce((sum, v) => sum + Number(v || 0), 0);
  return [label, ...platforms.map((p, i) => {
    const opened = total(i * 2), enrolled = total(i * 2 + 1);
    return `${p} ${opened}/${enrolled}${enrolled ? ' (' + pct(opened, enrolled) + ')' : ''}`;
  })].join(' · ');
}

async function earnPushRow(ns, dates, read, miss) {
  const before = miss.n;
  const keys = dates.flatMap(d => [
    ...['ko', 'en', 'ja'].map(loc => `push:stats:earn:${d}:${loc}`),
    ...['push_open', 'open', 'hg_trial_start'].flatMap(stage => ['ios', 'android'].map(p => `${ns}:${stage}:push_earn:${p}:${d}`)),
  ]);
  const values = await read(keys, miss);
  const label = '실적 전날 푸시(push_earn)';
  if (miss.n !== before) return label + ' 미조회';
  const sums = [0, 0, 0];
  let sent = 0, fail = 0;
  for (let i = 0; i < values.length; i++) {
    const col = i % 9;
    if (col < 3) {
      let stats = values[i];
      if (typeof stats === 'string') {
        try { stats = JSON.parse(stats); } catch { return label + ' 미조회'; }
      }
      sent += Number(stats?.sent || 0);
      fail += Number(stats?.fail || 0);
    } else sums[Math.floor((col - 3) / 2)] += Number(values[i] || 0);
  }
  const delivery = ns === 'fx' ? `발송 ${sent} · 실패 ${fail} · ` : '';
  return `${label}  ${delivery}탭 ${sums[0]} → 관문 열림 ${sums[1]} → 체험 시작 ${sums[2]}`;
}

async function newbieSent(ns, dates, stats) {
  let sent = '미조회';
  const url = process.env?.UPSTASH_REDIS_REST_URL || process.env?.KV_REST_API_URL;
  const token = process.env?.UPSTASH_REDIS_REST_READ_ONLY_TOKEN || process.env?.UPSTASH_REDIS_REST_TOKEN || process.env?.KV_REST_API_TOKEN;
  if (ns === 'fx' && url && token) {
    let total = 0;
    try {
      for (const day of dates) {
        const response = await fetch(`${url}/hget/push:stats:${stats}:${day}/sent`, {
          headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw Error();
        const { result } = await response.json();
        if (result !== null && !/^\d+$/.test(String(result))) throw Error();
        total += Number(result);
      }
      sent = total;
    } catch { /* 일부 날짜만 읽은 합계를 내지 않는다. */ }
  }
  return sent;
}

async function newbiePushRow(ns, dates, key, miss) {
  const before = miss.n;
  const tapKeys = dates.flatMap(day => ['ios', 'android'].map(p => `${ns}:push_open:push_newbie_d1:${p}:${day}`));
  const taps = await mget(tapKeys, key, miss);
  const opened = before === miss.n ? taps.reduce((sum, n) => sum + Number(n || 0), 0) : '미조회';
  const sent = await newbieSent(ns, dates, 'newbie');
  return `신규 설치자 다음 날 알림 · 발송 성공 ${sent} · 탭 ${opened}`;
}

// ★12/20 신규 D+2 — 탭(push_open) → 같은 실행의 첫 관문 열림 → 그 관문 체험 시작(funnelBeacon via=push_newbie_d2)
async function newbieD2PushRow(ns, dates, key, miss) {
  const before = miss.n;
  const keys = dates.flatMap(day => ['push_open', 'open', 'hg_trial_start']
    .flatMap(st => ['ios', 'android'].map(p => `${ns}:${st}:push_newbie_d2:${p}:${day}`)));
  const values = await mget(keys, key, miss);
  const label = '신규 D+2 알림(push_newbie_d2)';
  if (before !== miss.n) return label + ' · 미조회';
  const sums = [0, 0, 0];
  values.forEach((v, i) => { sums[Math.floor((i % 6) / 2)] += Number(v || 0); });
  const sent = await newbieSent(ns, dates, 'newbie-d2');
  return `${label} · 발송 성공 ${sent} · 탭 ${sums[0]} → 관문 열림 ${sums[1]} → 체험 시작 ${sums[2]}`;
}

// 코드 계속은 원래 출처에, 구매 결과만 전용 출처에 쌓인다.
function funnelTotalRows(rows) {
  const empty = () => Object.fromEntries(TABLE_STAGES.map(stage => [stage, 0]));
  const regular = empty(), code = empty();
  for (const [src, , counts] of rows) {
    for (const stage of TABLE_STAGES) {
      const total = stage.startsWith('code_') || CODE_PURCHASE_SRCS.includes(src) ? code : regular;
      total[stage] += counts[stage] || 0;
    }
  }
  const cells = total => TABLE_STAGES.map(stage => lpad(total[stage], 7)).join('');
  return [
    pad('합계', 24) + cells(regular) + lpad(pct(regular.cta, regular.open), 10) + lpad(pct(regular.buy_ok, regular.cta), 10) + ' (일반 성공/버튼)',
    pad('코드 합계', 24) + cells(code) + lpad('—', 10) + lpad(pct(code.buy_ok, code.code_cta), 10) + ' (성공/코드계속)',
  ];
}

function gatePurchaseRows(agg, platform) {
  const result = src => BUY_STAGES.map(stage => agg[src]?.[platform]?.[stage] || 0).join('/');
  return GATE_PURCHASE_SRCS.map(src =>
    `${platform} ${src} · 일반 CTA ${result(src)} · 코드 경로 ${result(src + '_code')}`);
}

async function reverse24Row(ns, dates, platform, arm, read) {
  const items = [['assign', '신규'], ['open', '제안 열림'], ['cta', 'CTA'], ['buy_ok', '성공'], ['buy_cancel', '취소']];
  if (arm === 'r') items.push(['start', '역체험 시작'], ['open:detail', '두 번째 종목'], ['open:save', '저장'], ['open:expiry', '만료']);
  const keys = items.flatMap(([metric]) => dates.map(day => `${ns}:reverse24:${arm}:${platform}:${day}:${metric}`));
  const values = await read(keys);
  return items.map(([, label], i) => label + ' ' + values.slice(i * dates.length, (i + 1) * dates.length)
    .reduce((sum, v) => sum + (Number(v) || 0), 0)).join(' · ');
}

async function gateOfferRows(ns, dates, platform, read) {
  const groups = ['regular', 's1'].flatMap(phase => ['monthly', 'annual'].map(plan => [phase, plan]));
  const values = await read(groups.flatMap(([phase, plan]) =>
    dates.map(day => `${ns}:hg_offer_at_open:hard_gate:${platform}:${day}:${phase}:${plan}`)));
  const rows = [];
  groups.forEach(([phase, plan], i) => {
    const days = values.slice(i * dates.length, (i + 1) * dates.length);
    for (const locale of ['ko', 'en', 'ja']) for (const variant of ['adback', 'mine', 'mineai', 'whypop', 'value', 'base']) {
      const counts = ['week', 'other', 'none'].map(trial => days.reduce((n, day) =>
        n + (Number(day?.[`${locale}|${variant}|${trial}`]) || 0), 0));
      if (counts.some(Boolean)) rows.push(`${platform} · ${phase} · ${locale} · ${variant} · ${plan} | ${counts.join('/')}`);
    }
  });
  return rows;
}

async function s1Row(ns, dates, platform, read) {
  const keys = Object.keys(S1_RESULTS).flatMap(src => dates.map(day => `${ns}:s1_offer_reach:${src}:${platform}:${day}`));
  const values = await read(keys);
  const counts = Object.values(S1_RESULTS).map((_, i) => values.slice(i * dates.length, (i + 1) * dates.length)
    .reduce((n, v) => n + (Number(v) || 0), 0));
  return counts.some(Boolean) ? Object.values(S1_RESULTS).map((label, i) => label + ' ' + counts[i]).join(' · ') : '';
}

async function day0Row(ns, dates, platform, read) {
  const entries = [
    ...DAY0_ROUTES.map(route => ['open', 'day0', route, ':route:' + route]),
    ['close', 'day0', '닫기'], ...Object.entries(DAY0_WHY).map(([src, label]) => ['fr_judge', src, label]),
  ];
  const keys = entries.flatMap(([stage, src, , suffix = '']) => dates.map(day => `${ns}:${stage}:${src}:${platform}:${day}${suffix}`));
  const values = await read(keys);
  return entries.map(([, , label], i) => label + ' ' + values.slice(i * dates.length, (i + 1) * dates.length)
    .reduce((n, v) => n + (Number(v) || 0), 0)).join(' · ');
}

const PC_CLICK = 'PC(수집기 섞임·판정 제외)';
// 사람 클릭은 기존 clk:sg를 사용한다. 고정 목록에 없는 당일 게시 태그도 색인에서 찾는다.
// Android의 from은 Play가 전달한 값이다. iOS·웹은 한 국가의 합계를 채널에 배분하지 않는다.
async function installRows(ns, dates, knownTags, read, miss) {
  const clk = ns === 'fx' ? 'clk' : 'clkp';
  const before = miss.n;
  const channels = new Map();
  function channel(tag) {
    if (!channels.has(tag)) channels.set(tag, { android: 0, ios: 0, desktop: 0, open: 0, trial: 0 });
    return channels.get(tag);
  }
  const groups = new Map();
  function group(day, country, platform) {
    const key = [day, country, platform].join(' ');
    if (!groups.has(key)) groups.set(key, { clicks: [], open: 0, repeat: 0, trial: 0 });
    return groups.get(key);
  }
  const parts = ['open:android', 'trial:android', 'open:ios', 'trial:ios', 'open:web', 'repeat:web'];
  const metrics = dates.flatMap(day => parts.map(part => [day, ...part.split(':')]));
  const values = await read(metrics.map(([day, event, platform]) => `${ns}:install:${event}:${platform}:${day}`), miss);
  metrics.forEach(([day, event, platform], i) => {
    for (const [field, count] of Object.entries(values[i] || {})) {
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      if (platform === 'android') {
        const match = /^([A-Za-z0-9_-]{1,64})\|[A-Za-z0-9_-]{0,64}$/.exec(field);
        if (match) channel(match[1])[event] += count;
      } else if (/^[A-Z]{2}$/.test(field)) group(day, field, platform)[event] += count;
    }
  });

  const slots = 256; // clickHuman.CLICK_INDEX_SLOTS
  const index = await read(dates.flatMap(day => Array.from({ length: slots }, (_, i) => `${clk}:idx:${day}:${i}`)), miss);
  const jobs = dates.flatMap((day, i) => {
    const tags = new Set([...knownTags, ...channels.keys()].filter(tag => /^[a-z0-9_]{1,40}$/.test(tag)));
    for (const slot of index.slice(i * slots, (i + 1) * slots)) {
      for (const entry of Object.keys(slot || {})) if (/^sg:[a-z0-9_]{1,40}$/.test(entry)) tags.add(entry.slice(3));
    }
    return [...tags].map(tag => [day, tag]);
  });
  const clicks = await read(jobs.map(([day, tag]) => `${clk}:sg:${tag}:${day}`), miss);
  jobs.forEach(([day, tag], i) => {
    for (const [field, count] of Object.entries(clicks[i] || {})) {
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      const human = /^(ios|android|desktop)\|human$/.exec(field);
      if (human) channel(tag)[human[1]] += count;
      const geo = /^(ios|desktop)\|country:([A-Z]{2})$/.exec(field);
      if (geo) group(day, geo[2], geo[1] === 'ios' ? 'ios' : 'web').clicks.push(tag + '=' + count);
    }
  });
  const rows = ['── ④ SIGNUM 설치 귀속 · 사람 클릭 · 기간 내 발생 합계(설치 코호트 아님) ──',
    `from | 안드 클릭 → Play 리퍼러 첫 실행 → 체험 시작 | iOS 클릭 | ${PC_CLICK}`];
  if (miss.n > before) rows.push('⚠ 일부 미조회 · 누락된 태그나 건수가 있을 수 있음');
  // 브라우저를 흉내 낸 분산 수집기가 사람 판정을 통과한다 — PC 클릭은 합계에도 채널 판정에도 넣지 않는다.
  const app = r => r.android + r.open + r.trial + r.ios > 0;
  const total = key => [...channels.values()].reduce((sum, r) => sum + r[key], 0);
  for (const [tag, r] of [...channels].filter(([, r]) => app(r)).sort((a, b) => b[1].trial - a[1].trial || b[1].open - a[1].open ||
    b[1].android - a[1].android || a[0].localeCompare(b[0]))) {
    rows.push(`${tag} | ${r.android} → ${r.open} → ${r.trial} | ${r.ios} | ${r.desktop}`);
  }
  if (!channels.size) rows.push('기록 없음');
  else {
    rows.push(`합계(PC 뺌) | ${total('android')} → ${total('open')} → ${total('trial')} | ${total('ios')}`);
    const pcOnly = [...channels].filter(([, r]) => !app(r)).sort((a, b) => b[1].desktop - a[1].desktop || a[0].localeCompare(b[0]));
    rows.push(`${PC_CLICK} 전체 ${total('desktop')} · PC 클릭만 있는 태그 ${pcOnly.length}개` +
      (pcOnly.length ? ': ' + pcOnly.map(([tag, r]) => `${tag} ${r.desktop}`).join(' · ') : ''));
  }
  rows.push('Play는 지원 버전 신규 설치부터 집계. PC 원격 설치·직접 스토어 링크로 안드 클릭 없이도 기록될 수 있음.',
    'iOS·웹 근사 비교 · 같은 ET일·국가·플랫폼 전체 합계, 채널별 정확 매칭 불가. 국가 미상 제외.',
    'ET일 국가 플랫폼 | from별 사람 클릭 | 신규 표식 | 체험 시작',
    'iOS는 hg_mark, 웹은 PC 클릭과 웹 법적 고지 노출−재노출 비교(설치·스토어 체험 확인 불가).');
  const isWeb = key => key.endsWith(' web');
  let pcHead = false;
  for (const [key, g] of [...groups].sort(([a], [b]) => isWeb(a) - isWeb(b) || b.localeCompare(a))) {
    const web = isWeb(key);
    if (web && !pcHead) { pcHead = true; rows.push(`아래부터 ${PC_CLICK}`); }
    rows.push(`${key} | ${g.clicks.sort().join(', ') || '—'} | ${Math.max(0, g.open - g.repeat)} | ${web ? '—' : g.trial}`);
  }
  if (!groups.size) rows.push('국가별 기록 없음');
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  const DAYS = Math.max(1, Math.min(45, Number(args.find((a) => /^\d+$/.test(a)) || 7)));
  const PREVIEW = args.includes('--preview');
  const KEY = proxyKey();
  const ns = PREVIEW ? 'fxp' : 'fx';
  const rns = PREVIEW ? 'refp' : 'ref';
  const dates = [...Array(DAYS)].map((_, i) => etDay(new Date(Date.now() - i * 864e5)));
  const miss = { n: 0 };

  // ① 퍼널 본표
  const mainKeys = [];
  for (const d of dates) for (const st of TABLE_STAGES) for (const s of TABLE_SRCS) for (const p of PLATS) {
    if (CODE_PURCHASE_SRCS.includes(s) && (!BUY_STAGES.includes(st) || p === 'web')) continue;
    mainKeys.push([`${ns}:${st}:${s}:${p}:${d}`, st, s, p]);
  }
  const mainVals = await mget(mainKeys.map((k) => k[0]), KEY, miss);
  const agg = {}; // src → plat → stage → n
  mainKeys.forEach(([, st, s, p], i) => {
    const n = Number(mainVals[i]) || 0;
    if (!n) return;
    ((agg[s] ||= {})[p] ||= {})[st] = ((agg[s][p] || {})[st] || 0) + n;
  });

  console.log(`\n── ① 구독 퍼널 (최근 ${DAYS}일 · ET ${dates[dates.length - 1]} ~ ${dates[0]}${PREVIEW ? ' · 프리뷰 칸' : ''}) ──`);
  const head = ['열림', '버튼', '성공', '취소', '오류', '복원됨', '복원없음', '복원오류', '코드열기', '코드계속', '코드PRO'];
  const funnelHeader = pad('출처', 16) + pad('플랫폼', 8) + head.map((h) => lpad(h, 7)).join('') + lpad('버튼/열림', 10) + lpad('성공/버튼', 10);
  console.log(funnelHeader);
  const rows = [];
  for (const s of TABLE_SRCS) for (const p of PLATS) {
    const r = agg[s]?.[p]; if (!r) continue;
    rows.push([s, p, r]);
  }
  rows.sort((a, b) => (b[2].open || 0) - (a[2].open || 0));
  function printFunnelRow([s, p, r]) {
    console.log(pad(SRC_KO[s] || s, 16) + pad(p, 8) + TABLE_STAGES.map((st) => lpad(r[st] || 0, 7)).join('') + lpad(pct(r.cta || 0, r.open || 0), 10) + lpad(pct(r.buy_ok || 0, r.cta || 0), 10));
  }
  // 전체 구독 합계에는 모든 출처를 포함하고, 무료 종목 상세 행은 전용 절에서 한 번 출력한다.
  rows.filter(([src]) => src !== 'hard_gate_onestock').forEach(printFunnelRow);
  if (!rows.length) console.log('(기록 없음)');
  console.log('─'.repeat(24 + 7 * TABLE_STAGES.length + 20));
  for (const row of funnelTotalRows(rows)) console.log(row);

  for (const platform of ['ios', 'android']) {
    const missed = { n: 0 };
    const row = await s1Row(ns, dates, platform, keys => mget(keys, KEY, missed));
    miss.n += missed.n;
    if (missed.n || row) console.log('1회차 체험 제안 ' + platform + ' · ' + (missed.n ? '미조회' : row));
  }
  console.log('신규 관문 최초 선택 · 플랫폼 · 정규/S1 · 언어 · 카드 · 상품 | 7일/기타 체험/정가');
  for (const platform of ['ios', 'android']) {
    const missed = { n: 0 };
    const offers = await gateOfferRows(ns, dates, platform, keys => mget(keys, KEY, missed));
    miss.n += missed.n;
    if (missed.n) console.log(platform + ' · 미조회');
    else for (const row of offers) console.log(row);
  }
  const codeMissReasons = Object.entries(CODE_MISS_WHY);
  for (const platform of ['ios', 'android']) {
    const missed = { n: 0 };
    const counts = await day0Row(ns, dates, platform, keys => mget(keys, KEY, missed));
    console.log(`day0 ${platform} · ${missed.n ? '미조회' : counts}`);
  }
  for (const platform of ['ios', 'android']) for (const arm of ['r', 'c']) {
    const missed = { n: 0 };
    const row = await reverse24Row(ns, dates, platform, arm, keys => mget(keys, KEY, missed));
    miss.n += missed.n;
    console.log(`역체험 ${arm} ${platform} · ${missed.n ? '미조회' : row}`);
  }
  console.log(await sandboxRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  console.log('관문 구매 성공/취소/오류 · 분리 전 코드 결과는 일반 CTA에 포함');
  for (const platform of ['ios', 'android']) {
    for (const row of gatePurchaseRows(agg, platform)) console.log(row);
  }
  const codeMissKeys = codeMissReasons.flatMap(([src]) => dates.map(day => `${ns}:fr_judge:${src}:ios:${day}`));
  const codeMissMiss = { n: 0 };
  const codeMissCounts = await mget(codeMissKeys, KEY, codeMissMiss);
  miss.n += codeMissMiss.n;
  // 조회 실패면 0 이 아니라 «미조회»로(관문 지적 5)
  console.log('코드 실패 → 체험 미노출 (iOS)  ' + (codeMissMiss.n ? '미조회' : codeMissReasons.map(([, label], i) => {
    const counts = codeMissCounts.slice(i * dates.length, (i + 1) * dates.length);
    return label + ' ' + counts.reduce((sum, n) => sum + (Number(n) || 0), 0);
  }).join(' · ')));

  // ★12/9 c29 — 열린 결제 화면 안 «코드가 안 됐나요? 대신 n일 무료»(보임 → 그 화면에서 체험 버튼)
  const cmInlineKeys = ['cm_inline', 'cm_inline_cta', 'cm_back', 'cm_touch'].flatMap(src => dates.map(day => `${ns}:fr_judge:${src}:ios:${day}`));
  const cmInlineMiss = { n: 0 };
  const cmInline = await mget(cmInlineKeys, KEY, cmInlineMiss);
  miss.n += cmInlineMiss.n;
  const cmSum = (i) => cmInline.slice(i * dates.length, (i + 1) * dates.length).reduce((sum, n) => sum + (Number(n) || 0), 0);
  console.log('코드 실패 → 열린 화면 안 체험 안내 (iOS)  ' + (cmInlineMiss.n ? '미조회' : `복귀 신호 ${cmSum(2)} · 터치로 복귀 확인 ${cmSum(3)} → 보임 ${cmSum(0)} → 체험 버튼 ${cmSum(1)}`));

  console.log(await restoreTrialRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));

  const prepaidKeys = PREPAID_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:other:android:${day}`));
  const prepaidMiss = { n: 0 };
  const prepaid = await mget(prepaidKeys, KEY, prepaidMiss);
  miss.n += prepaidMiss.n;
  const labels = ['노출', '탭', '성공', '취소', '대기', '오류'];
  console.log('인도 7일 선불  ' + (prepaidMiss.n ? '미조회' : PREPAID_STAGES.map((stage, i) => {
    const count = prepaid.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0);
    return `${labels[i] ?? stage} ${count}`;
  }).join(' · ')));

  console.log(await androidFirstOpenRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  console.log(await trialRouteRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  console.log(await trialDropRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  console.log(await playRetryRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  for (const line of await playNoticeRows(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss)) console.log(line);
  for (const line of await payMarketRows(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss)) console.log(line);
  for (const line of await androidCancelRows(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss)) console.log(line);

  for (const [source, label] of [
    ['push_morning_mine', '모닝 내 종목 푸시 탭'], ['push_morning_control', '모닝 비교군 푸시 탭'], ['push_morning_pop', '모닝 인기 종목 푸시 탭'], ['push_morning_popctl', '모닝 인기 비교군 푸시 탭'],
    ['push_weekly', '주간 미리보기 푸시 탭'], ['push_night', '야간 기능 푸시 탭'], ['push_year', '2026년 성적 푸시 탭'], ['push_event', '시장 소식 푸시 탭'], ['push_sig_why', SRC_KO.push_sig_why + ' 탭']]) {
    const keys = PLATS.flatMap(p => dates.map(d => `${ns}:push_open:${source}:${p}:${d}`));
    const missing = { n: 0 };
    const taps = await mget(keys, KEY, missing);
    miss.n += missing.n;
    console.log(label + '  ' + (missing.n ? '미조회' : PLATS.map((p, i) =>
      p + ' ' + taps.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0)).join(' · ')));
  }

  for (const plat of PLATS) {
    const keys = SHOCK_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:dash:${plat}:${day}`));
    const values = await mget(keys, KEY, miss);
    const totals = SHOCK_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0));
    if (totals.some(Boolean)) console.log(`선물 급변 카드 ${plat} · 노출 ${totals[0]} · 펼침 ${totals[1]} · 페이월 ${totals[2]}`);
  }
  for (const plat of PLATS) {
    const values = await mget(WHY_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:dash:${plat}:${day}`)), KEY, miss);
    const totals = WHY_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0));
    if (totals.some(Boolean)) console.log(`«왜 움직였나» 보임 ${plat} · 대시보드 ${totals[0]} · 종목 화면 ${totals[1]} · 내 종목 ${totals[2]} · 첫 실행 ${totals[3]}`);
  }
  for (const plat of PLATS) {
    const values = await mget(WHY_BOARD_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:dash:${plat}:${day}`)), KEY, miss);
    const totals = WHY_BOARD_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0));
    if (totals.some(Boolean)) console.log(`첫 화면 «왜 움직였나» 카드 ${plat} · 보임 ${totals[0]} · 넘김 ${totals[1]} · 종목 화면 ${totals[2]} · 담기 ${totals[3]} · 공유 ${totals[4]}`);
  }
  for (const plat of PLATS) {
    const values = await mget(YEAR_CARD_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:app:${plat}:${day}`)), KEY, miss);
    const totals = YEAR_CARD_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0));
    if (totals.some(Boolean)) console.log(`2026년 성적표 ${plat} · 내 종목으로 열림 ${totals[0]} · 고르기로 열림 ${totals[1]} · 성적표 보기 ${totals[2]} · 담기 ${totals[3]} · 공유 ${totals[4]} · 종목 화면 ${totals[5]}`);
  }

  for (const plat of PLATS) {
    const values = await mget(WIDGET_STAGES.flatMap(st => dates.map(day => `${ns}:${st}:app:${plat}:${day}`)), KEY, miss);
    const totals = WIDGET_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0));
    if (totals.some(Boolean)) console.log(`홈 화면 위젯 ${plat} · 안내 보임 ${totals[0]} · 추가 방법 ${totals[1]} · 위젯으로 열림 ${totals[2]}`);
  }

  const viewKeys = VIEW_SCREENS.flatMap(screen => PLATS.flatMap(platform =>
    dates.map(day => `${ns}:view:${screen}:${platform}:${day}`)));
  const views = await mget(viewKeys, KEY, miss);
  console.log('\n── 화면 열람(기기·일) ──');
  console.log(['화면', ...PLATS].join(' | '));
  VIEW_SCREENS.forEach((screen, i) => {
    const counts = PLATS.map((_, j) => {
      const start = (i * PLATS.length + j) * DAYS;
      return views.slice(start, start + DAYS).reduce((sum, n) => sum + (Number(n) || 0), 0);
    });
    console.log([screen, ...counts].join(' | '));
  });

  // 체험 상품 계측은 기존 open·cta 합계와 별도로 진입점·플랫폼별로 보여 준다.
  console.log('\n── 체험 상품 (횟수) ──');
  console.log('진입점 · 플랫폼 | 기본 연간/월간 | 체험 버튼 연간/월간');
  for (const src of ['hard_gate', 'first_run', 'daily_open', 'trial_announce', 'day0', 'reoffer']) {
    for (const platform of ['ios', 'android']) {
      const keys = TRIAL_PLAN_STAGES.flatMap(stage => dates.map(day => `${ns}:${stage}:${src}:${platform}:${day}`));
      const values = await mget(keys, KEY, miss);
      const counts = TRIAL_PLAN_STAGES.map((_, i) => values.slice(i * DAYS, (i + 1) * DAYS).reduce((n, v) => n + (Number(v) || 0), 0));
      console.log(`${SRC_KO[src]} · ${platform} | ${counts[0]}/${counts[1]} | ${counts[2]}/${counts[3]}`);
    }
  }

  console.log('\n진입점 · 플랫폼 | CTA 보임/스크롤 아래/스크롤 후 보임 | 첫 동작');
  for (const row of await paywallCtaRows(ns, dates, (keys, missing) => mget(keys, KEY, missing))) console.log(row);

  console.log('\n── 체험 화면 인사이트 · 화면 언어별 버튼/열림 ──');
  const gateKeys = [];
  for (const src of ['hard_gate', 'hard_gate_all', 'first_run', 'hard_gate_onestock', 'day0']) for (const platform of ['ios', 'android']) {
    for (const locale of ['ko', 'en', 'ja']) for (const variant of ['base', 'value', 'mine', 'mineai', 'whypop', 'adback']) {
      // 종목 1개 제안 화면은 언어·변형별로 카드 표시만 저장된다(열림·버튼은 원래 줄에서 본다)
      for (const stage of src === 'hard_gate_onestock' ? (variant !== 'base' ? ['gate_value_shown'] : []) : variant !== 'base' ? ['open', 'cta', 'gate_value_shown'] : ['open', 'cta']) {
        for (const day of dates) gateKeys.push([`${ns}:${stage}:${src}:${platform}:${day}:gate:${locale}:${variant}`, `${SRC_KO[src]} · ${platform} · ${locale} · ${variant}`, stage]);
      }
    }
  }
  const gateVals = await mget(gateKeys.map(([key]) => key), KEY, miss);
  const gateRows = {};
  gateKeys.forEach(([, row, stage], i) => {
    const counts = gateRows[row] ||= { open: 0, cta: 0, gate_value_shown: 0 };
    counts[stage] += Number(gateVals[i]) || 0;
  });
  for (const [row, counts] of Object.entries(gateRows)) {
    if (counts.open || counts.cta || counts.gate_value_shown) console.log(row.includes(SRC_KO.hard_gate_onestock) ? `${row} | 카드 ${counts.gate_value_shown}` : `${row} | ${counts.cta}/${counts.open} (${pct(counts.cta, counts.open)}) · 카드 ${counts.gate_value_shown}`);
  }

  console.log(await gateReceiptRow(ns, dates, (keys, missing) => mget(keys, KEY, missing)));

  // ② 버전·오류 코드(한 날짜에 한 키로 모은 분해표)
  const blobKeys = dates.flatMap((d) => [`${ns}:v:${d}`, `${ns}:c:${d}`]);
  const blobs = await mget(blobKeys, KEY, miss);
  const ver = {}, code = {};
  const adPassCodes = {};
  blobs.forEach((b, i) => {
    if (!b || typeof b !== 'object') return;
    const into = blobKeys[i].includes(':v:') ? ver : code;
    for (const [k, n] of Object.entries(b)) {
      const [stage, platform, reason] = k.split('|');
      if (into === code && stage === 'hg_adpass_fail') {
        const name = `${platform}/${reason}`;
        adPassCodes[name] = (adPassCodes[name] || 0) + (Number(n) || 0);
      }
      if (NON_FUNNEL_STAGES.has(stage)) continue;
      into[k] = (into[k] || 0) + (Number(n) || 0);
    }
  });
  const verRows = Object.entries(ver).sort((a, b) => b[1] - a[1]);
  if (verRows.length) {
    console.log('\n── 앱 버전별 (단계|플랫폼|버전) ──');
    for (const [k, n] of verRows) console.log(pad(k, 32) + lpad(n, 6));
  }
  const codeRows = Object.entries(code).sort((a, b) => b[1] - a[1]);
  console.log('\n── 오류 코드 (단계|플랫폼|코드) ──');
  if (!codeRows.length) console.log('(오류 없음)');
  for (const [k, n] of codeRows) { const c = k.split('|')[2]; console.log(pad(k, 32) + lpad(n, 6) + '  ' + (CODE_KO[c] || '')); }


  // ④ 첫 실행 «가치 먼저» (2026-10-12 · 코드 src/lib/app/firstRunValue.ts) — 하루 합계만, 식별자·종목 없음
  //   퍼널: 법적 고지 노출 → 마침 → 가치 노출 → (고른 수) → 담고 계속/건너뛰기 → 알림 노출 → 알림 받기/나중에 → 권한 허용/거절
  //   안드로이드 앱도 보낸다(2026-10-14~, FUNNEL_SEND_ANDROID). web = 브라우저(자체 점검기·내 확인 접속 포함) — 앱 숫자는 ios·android 로 본다.
  const onbKeys = [];
  for (const d of dates) for (const p of PLATS) {
    for (const [st, srcs] of [
      ['onb_show', ['onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert', 'onb_lko', 'onb_len', 'onb_lja', 'onb_lrep']],
      ['onb_done', ['onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert', 'onb_lko', 'onb_len', 'onb_lja']],
      ['onb_skip', ['onb_value', 'onb_notif']],
      ['onb_pick', ['onb_n1', 'onb_n2', 'onb_n3', 'onb_lwhy', 'onb_smp', 'onb_smptap', 'onb_dflt', 'onb_dkeep', 'onb_dedit']],
      ['onb_perm', ['onb_allow', 'onb_deny', 'onb_quiet', 'onb_loud', 'onb_loudno']],
      ['onb_card', ['onb_ai', 'onb_noai', 'onb_earn', 'onb_lwhy']],
      ['onb_nudge', ['onb_legal']],
      ['onb_pin', ['onb_legal']],
      ['onb_tap', ['onb_legal']],
      ['onb_check', ['onb_legal']],
      ['onb_hide', ['onb_legal']],
      ['onb_back', ['onb_legal', 'onb_value', 'onb_notif']],
    ]) for (const s of srcs) onbKeys.push([`${ns}:${st}:${s}:${p}:${d}`, p, st, s]);
  }
  const onbVals = await mget(onbKeys.map((k) => k[0]), KEY, miss);
  const onb = {}; // plat → "stage:src" → n
  onbKeys.forEach(([, p, st, s], i) => { const n = Number(onbVals[i]) || 0; if (n) { const r = (onb[p] ||= {}); r[`${st}:${s}`] = (r[`${st}:${s}`] || 0) + n; } });
  // ★11/24 web 법적 고지 오독 방지 — ET 11/20 까지 web 노출은 대부분 자체 점검기(screenprobe, 11/20 21:59 KST 서버 봇 필터로 차단)였다(UA 미구분 — «그 날짜까지 쌓인 수»로만 적는다).
  //   «web 786 → 마침 1» 을 «사람이 벽에 막힌다»로 두 번(11/20·11/24) 읽었다. 그 날짜분을 따로 세어 [web] 머리에 적는다.
  const webProbeEra = onbKeys.reduce((a, [k, p, st, s], i) => a + (p === 'web' && st === 'onb_show' && s === 'onb_legal' && k.slice(-10) <= WEB_PROBE_LAST_ET ? (Number(onbVals[i]) || 0) : 0), 0);
  console.log(`\n── ④ 첫 실행 «가치 먼저» (최근 ${DAYS}일 · 플랫폼별) ──`);
  for (const line of await androidLegalRows(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss)) console.log(line);
  const onbPlats = PLATS.filter((p) => onb[p]);
  if (!onbPlats.length) console.log('(기록 없음 — 새로 설치한 기기부터 쌓인다. 기존 사용자는 첫 안내를 이미 마쳐 뜨지 않는다)');
  for (const p of onbPlats) {
    const g = (st, src) => onb[p][`${st}:${src}`] || 0;
    console.log(`[${p}]`);
    if (p === 'web') console.log(`  ⚠ web 은 앱 사용자가 아니다 — 노출 중 ${webProbeEra}건은 ET ${WEB_PROBE_LAST_ET} 까지 쌓인 것 — 그 시기는 자체 점검기(screenprobe)가 대부분이다(UA 미구분 · 기동당 4쪽으로 수가 맞음, 11/20 판독). 그 뒤도 우리 검증 접속(ego 브라우저)이 섞인다. 사람 웹 방문은 mkt-funnel-human.js 의 PV 로 본다.`);
    console.log('  법적 고지   노출 ' + lpad(g('onb_show', 'onb_legal'), 4) + ' → 마침 ' + lpad(g('onb_done', 'onb_legal'), 4) + '  (' + pct(g('onb_done', 'onb_legal'), g('onb_show', 'onb_legal')) + ')' + (g('onb_nudge', 'onb_legal') ? ' · 동의 전 회색 [계속] 누름 ' + g('onb_nudge', 'onb_legal') + '(→ 체크 줄로 굴림 · 고정 줄이 떠 있으면 그 줄 깜빡임)' : '') + (g('onb_pin', 'onb_legal') ? ' · 고정 체크 줄 보임 ' + g('onb_pin', 'onb_legal') + '(체크 줄이 화면 밖이던 기기)' : ''));
    {
      // ★11/20 법적 고지 진단(lib/app/legalDiag) — 배포 뒤 날짜부터 쌓인다. 언어별 노출→마침 · 재실행 노출 · 만짐 · 체크 · 떠남
      const lk = ['onb_lko', 'onb_len', 'onb_lja'].map((s) => s.slice(5) + ' ' + g('onb_show', s) + '→' + g('onb_done', s) + ' (' + pct(g('onb_done', s), g('onb_show', s)) + ')');
      const diag = ['onb_lko', 'onb_len', 'onb_lja'].reduce((a, s) => a + g('onb_show', s) + g('onb_done', s), 0) + g('onb_show', 'onb_lrep') + g('onb_tap', 'onb_legal') + g('onb_check', 'onb_legal') + g('onb_hide', 'onb_legal') + g('onb_back', 'onb_legal');   // 마침만 있는 날도 줄을 낸다(관문 11200637)
      if (diag) {
        console.log('    └ 언어별 노출→마침  ' + lk.join(' · ') + ' · 재실행 노출(이 기기가 전에도 봄) ' + g('onb_show', 'onb_lrep') + '  (ET 날짜별 합계끼리의 비 — 자정 앞뒤로 갈린 몇 건은 오차, 위 «노출 → 마침»과 같은 방식)');
        if (p === 'android') console.log(legalFirstShowRow(g('onb_show', 'onb_legal'), g('onb_show', 'onb_lrep'), g('onb_done', 'onb_legal')));
        console.log('    └ 마치기 전 행동    화면 만짐 ' + g('onb_tap', 'onb_legal') + ' · 동의 체크 ' + g('onb_check', 'onb_legal') + ' · 앱 떠남(홈·전환) ' + g('onb_hide', 'onb_legal') + '  (실행당 1회 · 노출 대비 만짐 ' + pct(g('onb_tap', 'onb_legal'), g('onb_show', 'onb_legal')) + ' · 체크 ' + pct(g('onb_check', 'onb_legal'), g('onb_show', 'onb_legal')) + ')');
        // ★11/22 안드 뒤로 가기 — 예전엔 곧바로 앱이 닫혔다(«앱 떠남»에 섞임). 이제 첫 번째는 막고 체크 줄 강조, 2초 안 두 번째면 앱 내림(lib/app/onbBack)
        const bk = g('onb_back', 'onb_legal') + g('onb_back', 'onb_value') + g('onb_back', 'onb_notif');
        if (bk) console.log('    └ 뒤로 가기(첫 번째 막음)  법적 고지 ' + g('onb_back', 'onb_legal') + ' · 가치 ' + g('onb_back', 'onb_value') + ' · 알림 ' + g('onb_back', 'onb_notif') + '  (실행당 1회 · 11/22 배포 뒤부터)');
      }
    }
    console.log('  가치(새)    노출 ' + lpad(g('onb_show', 'onb_value'), 4) + ' → 담고 계속 ' + lpad(g('onb_done', 'onb_value'), 4) + ' (' + pct(g('onb_done', 'onb_value'), g('onb_show', 'onb_value')) + ') · 건너뛰기 ' + lpad(g('onb_skip', 'onb_value'), 4) + ' (' + pct(g('onb_skip', 'onb_value'), g('onb_show', 'onb_value')) + ')');
    const picked = g('onb_pick', 'onb_n1') + g('onb_pick', 'onb_n2') + g('onb_pick', 'onb_n3');
    console.log('    고른 수    1개 ' + lpad(g('onb_pick', 'onb_n1'), 4) + ' · 2개 ' + lpad(g('onb_pick', 'onb_n2'), 4) + ' · 3개 ' + lpad(g('onb_pick', 'onb_n3'), 4) + '  → 평균 ' + (picked ? ((g('onb_pick', 'onb_n1') + 2 * g('onb_pick', 'onb_n2') + 3 * g('onb_pick', 'onb_n3')) / picked).toFixed(2) : '—') + '개');
    if (g('onb_pick', 'onb_smp')) console.log('    예시 카드  보임 ' + lpad(g('onb_pick', 'onb_smp'), 4) + ' → 눌러서 고름 ' + lpad(g('onb_pick', 'onb_smptap'), 4));
    if (g('onb_pick', 'onb_dflt')) {
      const dShow = g('onb_pick', 'onb_dflt'), dKeep = g('onb_pick', 'onb_dkeep'), dEdit = g('onb_pick', 'onb_dedit');
      console.log('    기본 선택  골라 둔 채 시작 ' + lpad(dShow, 4) + ' → 그대로 담음 ' + lpad(dKeep, 4) + ' (' + pct(dKeep, dShow) + ') · 바꿔 담음 ' + lpad(dEdit, 4) + ' (' + pct(dEdit, dShow) + ') · 나머지(건너뛰기·이탈) ' + lpad(Math.max(0, dShow - dKeep - dEdit), 4) + '  (2026-11-13~ 실적 임박 인기 종목 기본 선택)');
    }
    if (g('onb_card', 'onb_lwhy')) console.log('    법적 고지 위 이유 한 줄 보임 ' + lpad(g('onb_card', 'onb_lwhy'), 4));
    const cards = g('onb_card', 'onb_ai') + g('onb_card', 'onb_noai');
    console.log('    카드 상태  AI 한 줄 있음 ' + lpad(g('onb_card', 'onb_ai'), 4) + ' / 없음 ' + lpad(g('onb_card', 'onb_noai'), 4) + ' (있음 ' + pct(g('onb_card', 'onb_ai'), cards) + ') · 실적 임박 줄 ' + lpad(g('onb_card', 'onb_earn'), 4));
    console.log('  알림(새)    노출 ' + lpad(g('onb_show', 'onb_notif'), 4) + ' → [알림 받기] ' + lpad(g('onb_done', 'onb_notif'), 4) + ' (' + pct(g('onb_done', 'onb_notif'), g('onb_show', 'onb_notif')) + ') · [나중에] ' + lpad(g('onb_skip', 'onb_notif'), 4) + ' (' + pct(g('onb_skip', 'onb_notif'), g('onb_show', 'onb_notif')) + ')');
    console.log('  알림 권한   허용 ' + lpad(g('onb_perm', 'onb_allow'), 4) + ' · 거절 ' + lpad(g('onb_perm', 'onb_deny'), 4) + ' · [나중에] 뒤 조용히 배달 ' + g('onb_perm', 'onb_quiet') + '  → 허용률 ' + pct(g('onb_perm', 'onb_allow'), g('onb_perm', 'onb_allow') + g('onb_perm', 'onb_deny')) + ' (권한 창 결과 기준) · 노출 대비 허용 ' + pct(g('onb_perm', 'onb_allow'), g('onb_show', 'onb_notif')));
    if (g('onb_perm', 'onb_loud') || g('onb_perm', 'onb_loudno')) console.log('    조용한 배달 → 알림 켤 때 다시 물음(12/31~)  허용 ' + g('onb_perm', 'onb_loud') + ' · 거절 ' + g('onb_perm', 'onb_loudno'));
    if (g('onb_show', 'onb_oldalert') || g('onb_done', 'onb_oldalert')) {
      console.log('  옛 흐름 2/2 노출 ' + lpad(g('onb_show', 'onb_oldalert'), 4) + ' → [시작하기] ' + lpad(g('onb_done', 'onb_oldalert'), 4) + '  (끄기 스위치 onb2:off 일 때 · 허용률은 위 «알림 권한»에 합산됨)');
    }
  }

  // ★11/20 첫 실행 체험 페이월 도달 — 첫 실행 마침(알림 단계 받기+나중에, 알림 단계가 없으면 가치 단계 끝) 대비 판정 시작·열림·안 보인 이유
  //   (lib/app/firstRunPaywall · fr_judge 는 배포 뒤 날짜부터 쌓인다. 판정 시작 = 결론 하나(열림 또는 이유 하나) + 판정 중 화면 이동)
  {
    const frKeys = [];
    for (const d of dates) for (const p of ['ios', 'android']) {
      for (const s of FR_SRCS) frKeys.push([`${ns}:fr_judge:${s}:${p}:${d}`, p, s]);
      frKeys.push([`${ns}:open:first_run:${p}:${d}`, p, 'open']);
      frKeys.push([`${ns}:cta:first_run:${p}:${d}`, p, 'cta']);
      frKeys.push([`${ns}:buy_ok:first_run:${p}:${d}`, p, 'buy_ok']);
      for (const [st, src] of [['onb_done', 'onb_notif'], ['onb_skip', 'onb_notif'], ['onb_done', 'onb_oldalert']]) frKeys.push([`${ns}:${st}:${src}:${p}:${d}`, p, `${st}:${src}`]);
    }
    const frVals = await mget(frKeys.map((k) => k[0]), KEY, miss);
    const fr = {};
    frKeys.forEach(([, p, s], i) => { const n = Number(frVals[i]) || 0; const r = (fr[p] ||= {}); r[s] = (r[s] || 0) + n; });
    console.log(`\n── 첫 실행 체험 페이월 도달 (최근 ${DAYS}일 · 횟수 · 첫 실행 마침 = 알림 단계 받기+나중에+옛 흐름 시작하기) ──`);
    for (const p of ['ios', 'android']) {
      const r = fr[p] || {};
      const doneOnb = (r['onb_done:onb_notif'] || 0) + (r['onb_skip:onb_notif'] || 0) + (r['onb_done:onb_oldalert'] || 0);
      const outs = FR_SRCS.filter((s) => s !== 'fr_try' && s !== 'fr_late');
      const skipped = outs.reduce((a, s) => a + (r[s] || 0), 0);
      console.log(`${p}  첫 실행 마침 ${doneOnb} → 판정 시작 ${r.fr_try || 0} → 열림 ${r.open || 0} (마침 대비 ${pct(r.open || 0, doneOnb)} · 판정 대비 ${pct(r.open || 0, r.fr_try || 0)}) · 재시도·늦게 보임 ${r.fr_late || 0} · 버튼 ${r.cta || 0} · 결제 ${r.buy_ok || 0}`);
      if (r.fr_try || skipped) console.log('   └ 안 보인 이유  ' + outs.map((s) => `${FR_KO[s]} ${r[s] || 0}`).join(' · ') + `  (판정 시작 − 열림 − 이유 합 = 판정 중 앱 끔·화면 이동 ${Math.max(0, (r.fr_try || 0) - (r.open || 0) - skipped)})`);
    }
  }

  // 구매·복원·코드 결과는 기존 구독 퍼널의 hard_gate 행과 같은 카운터다.
  {
    const keys = [];
    for (const day of dates) for (const p of ['ios', 'android']) {
      keys.push([`${ns}:hg_all_check:hard_gate_all:${p}:${day}`, p, 'hg_all_check']);
      for (const stage of ['trial_default_annual', 'trial_default_monthly']) {
        keys.push([`${ns}:${stage}:hard_gate_all:${p}:${day}`, p, 'trial_default']);
      }
      if (p === 'android') for (const stage of HG_ALL_CTA) keys.push([`${ns}:${stage}:hard_gate_all:${p}:${day}`, p, stage]);
      keys.push([`${ns}:gate_ask_show:hard_gate_all:${p}:${day}`, p, 'gate_ask_show']);
      for (const src of Object.keys(GATE_ASK_REASONS)) keys.push([`${ns}:gate_ask_pick:${src}:${p}:${day}`, p, src]);
      keys.push([`${ns}:hg_all_skip:hg_ready:${p}:${day}`, p, 'all_hg_ready']);
      for (const src of HG_ALL_DIAG) keys.push([`${ns}:hg_all_diag:${src}:${p}:${day}`, p, src]);
      for (const src of Object.keys(HG_ALL_SKIPS)) keys.push([`${ns}:hg_all_skip:${src}:${p}:${day}`, p, `all_${src}`]);
      for (const src of Object.keys(HG_DIAG)) keys.push([`${ns}:fr_judge:${src}:${p}:${day}`, p, src]);
      for (const src of [...Object.keys(HG_UNOPENED), ...HG_CONFIG_SRCS, ...HG_SKIP_REASONS, ...HG_RUN_SRCS, ...HG_RECOVER_SRCS]) keys.push([`${ns}:fr_judge:${src}:${p}:${day}`, p, src]);
      if (p === 'android') for (const src of HG_TIMINGS) keys.push([`${ns}:fr_judge:${src}:${p}:${day}`, p, src]);
      for (const stage of HG_SHOWN) for (const src of p === 'android' ? HG_OPTIONS : ['hard_gate']) {
        keys.push([`${ns}:${stage}:${src}:${p}:${day}`, p, stage, src]);
      }
      for (const [stage, src] of [['onestock_card_shown', 'card'], ['onestock_open', 'card'], ['onestock_open', 'self'], ['onestock_gate', 'hard_gate_onestock']]) {
        keys.push([`${ns}:${stage}:${src}:${p}:${day}`, p, `${stage}_${src}`]);
      }
      for (const src of ONE_STOCK_WHY) keys.push([`${ns}:onestock_why:${src}:${p}:${day}`, p, src]);
      for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock']) for (const stage of HG_AD_PASS) {
        keys.push([`${ns}:${stage}:${src}:${p}:${day}`, p, `${src}_${stage}`]);
      }
      for (const stage of HG_CANCEL) keys.push([`${ns}:${stage}:hard_gate:${p}:${day}`, p, stage]);
      // ★12/10 iOS 관문 열림 때 7일 체험 표시 여부
      if (p === 'ios') for (const stage of ['hg_ios_trial', 'hg_ios_plain']) for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock']) keys.push([`${ns}:${stage}:${src}:${p}:${day}`, p, `${stage}_${src}`]);
    }
    // 판정 도중 네이티브 브리지가 사라지면 비콘 플랫폼도 web으로 기록될 수 있다.
    for (const day of dates) keys.push([`${ns}:fr_judge:hg_off_plat:web:${day}`, 'web', 'hg_off_plat']);
    const values = await mget(keys.map(([key]) => key), KEY, miss);
    const counts = { ios: {}, android: {}, web: {} };
    keys.forEach(([, p, ...fields], i) => {
      for (const field of fields) counts[p][field] = (counts[p][field] || 0) + (Number(values[i]) || 0);
    });
    function printAdPass(p, src) {
      const [shown, started, ads, ok, failed, trials, capped] = HG_AD_PASS.map(stage => counts[p][`${src}_${stage}`] || 0);
      console.log(`     광고 하루 이용 보임→시작 ${shown}→${started} · 광고 편 완료 ${ads} · 하루 이용 확정 ${ok} · 실패 ${failed} ‖ 이 관문 전체의 체험 시작(광고와 무관) ${trials}${capped ? ` · 7일에 3일 다 써 단추 숨김 ${capped}` : ''}`);
    }
    { const i = counts.ios, f = (s) => `${i[`hg_ios_trial_${s}`] || 0}/${i[`hg_ios_plain_${s}`] || 0}`;
      console.log(`\n── iOS 관문 열림 때 무료 체험 표시/없음(12/10~)  신규 ${f('hard_gate')} · 기존 ${f('hard_gate_all')} · 종목 1개 ${f('hard_gate_onestock')}`); }
    console.log('\n── 신규 설치 관문 (횟수 · 표식은 스위치 off 기간 포함) ──');
    for (const p of ['ios', 'android']) {
      const c = counts[p];
      const r = agg.hard_gate?.[p] || {};
      const diag = Object.entries(HG_DIAG).map(([src, label]) => `${label} ${counts[p][src] || 0}`);
      console.log(`${p}  ${diag[0]} · 열림 ${r.open || 0} · 버튼 ${r.cta || 0} · 결제 ${r.buy_ok || 0} · 복원 ${r.restore_ok || 0} · 코드 열기 ${r.code_open || 0} · 코드 PRO ${r.code_pro || 0} · 실패 안전 ${diag.slice(1).join(' · ')} · PRO로 건너뜀(본인/공유/결제 중) ${c.hg_ent_pro}/${c.hg_ent_shared}/${c.hg_ent_pending} · 꺼짐(표식/스위치/플랫폼) ${c.hg_off_mark}/${c.hg_off_switch}/${c.hg_off_plat}`);
      if (p === 'android') {
        const phases = Object.entries(HG_PHASES).map(([phase, label]) => label + ' ' + HG_BUCKETS.map(b => c[`hg_ms_${phase}_${b}`] || 0).join('/'));
        console.log(`     단계별 소요(0–2/2–5/5–8/8+초)  ${phases.join(' · ')}`);
      }
      printAdPass(p, 'hard_gate');
      console.log(`     설정 읽기(회차당 각 1회)  첫 읽기 실패 ${c.hg_cfg_fail} · 재시도 성공 ${c.hg_cfg_retry_ok} · 24시간 내 저장값 사용 ${c.hg_cfg_cached}`);
      console.log(`     첫 실패(시간 초과/503/기타)  관문 ${c.hg_cfg_gate_timeout}/${c.hg_cfg_gate_503}/${c.hg_cfg_gate_other} · 종목 ${c.hg_cfg_stock_timeout}/${c.hg_cfg_stock_503}/${c.hg_cfg_stock_other}`);
      console.log(`     선로딩·재시도(12/20~)  청크 선로딩 시작 ${c.hg_pf_start} → 완료 0–2/2–5/5–8/8+초 ${c.hg_pf_lt2}/${c.hg_pf_2to5}/${c.hg_pf_5to8}/${c.hg_pf_8p} · 실패 ${c.hg_pf_fail} · 1회 재시도 예약(설정 실패/시간 초과) ${c.hg_rt_cfg}/${c.hg_rt_to} → 열림 ${c.hg_rt_open} · 건너뜀(겹침/설정 재실패/꺼짐·PRO/판정 실패/회차 바뀜) ${c.hg_rt_busy}/${c.hg_rt_nocfg}/${c.hg_rt_off}/${c.hg_rt_fail}/${c.hg_rt_gone}`);
      console.log(`     1~2회차 중 무료 통과 ${c.hg_pass12} · 관문 회차 도달 ${c.hg_reach3} · 72시간 경과 관문 ${c.hg_age72} · 2번째 실행까지 체험 시작 ${c.hg_trial12} · 열림 1/2/3/4+/미상 ${c.hg_run1}/${c.hg_run2}/${c.hg_run3}/${c.hg_run4p}/${c.hg_run_unknown}`);
      console.log(`     도달 뒤 미열림 사유  ${Object.entries(HG_UNOPENED).map(([src, label]) => `${label} ${c[src] || 0}`).join(' · ')}`);
      let optionText = '';
      if (p === 'android') {
        const otherFree = c.hg_opt_base_free + c.hg_opt_other_free;
        const withFree = c.hg_opt_trial + otherFree;
        const withoutFree = c.hg_opt_base_none + c.hg_opt_other_none;
        const base = c.hg_opt_base_free + c.hg_opt_base_none;
        const other = c.hg_opt_other_free + c.hg_opt_other_none;
        optionText = ` · 옵션 freePhase 있음/없음 ${withFree}/${withoutFree} · 기본 trial/base/other ${c.hg_opt_trial}/${base}/${other} · 다른 옵션에만 체험 ${otherFree}`;
      }
      console.log(`     버튼 표시 체험/정가  연간 ${c.hg_annual_trial}/${c.hg_annual_price} · 월간 ${c.hg_monthly_trial}/${c.hg_monthly_price}${optionText} · SDK 취소 <2초/2–10초/>10초 ${c.hg_cancel_lt2}/${c.hg_cancel_2to10}/${c.hg_cancel_gt10}`);
    }
    if (counts.web.hg_off_plat) console.log(`web  꺼짐(플랫폼) ${counts.web.hg_off_plat}`);
    console.log('\n── 종목 1개 무료 (횟수) ──');
    for (const p of ['ios', 'android']) {
      const c = counts[p];
      console.log(`${p}  카드 노출 ${c.onestock_card_shown_card} · 실제 보임/누름(12/8~) ${c.os_card_seen}/${c.os_card_tap} · 첫 열람 카드/직접 ${c.onestock_open_card}/${c.onestock_open_self} · 관문 열림 ${c.onestock_gate_hard_gate_onestock}`);
      console.log(`     이번 발표 저장/결과 노출/누름/닫기  ${c.follow_save || 0}/${c.follow_card_shown || 0}/${c.follow_card_tap || 0}/${c.follow_card_close || 0}`);
      const askCounts = moment => ASK_ACTIONS.map(action => c[`os_ask_${moment}_${action}`] || 0).join('/');
      console.log(`     첫 실행 제안(노출/구독 버튼/결제/닫기/광고/코드/복원/약관/개인정보/월간/연간/평생)  A ${askCounts('a')} · B ${askCounts('b')} · C ${askCounts('c')}`);
      printAdPass(p, 'hard_gate_onestock');
      console.log(`     진단(12/6~)  대상 ${c.os_target} · 스위치 꺼짐(구버전은 저장소 실패 포함)/읽기 실패 ${c.os_switch_off}/${c.os_switch_fail} · 웹 권한·판정 불가 ${c.os_tier} → 준비됨 ${c.os_session} · 준비 실패·시간 초과 ${c.os_fallback} · PRO·결제 중 ${c.os_skip} · 광고 하루 이용 ${c.os_adpass} → 세션 연결(카드 표시 전·재마운트 시 중복 가능) ${c.os_pub} · 카드 후보 없음(원천 실패 포함) ${c.os_nocard} · 자동 열기 ${c.os_autoopen} · 실제 카드 표시는 위 «카드 노출»`);
      console.log(`     자동 열기(12/10~ 진단, 기간 합계 — 12/10 이전 열림 포함)  시도 ${c.os_ao_try || 0} → 열림 ${c.os_autoopen || 0} · 건너뜀: 스위치 꺼짐·읽기 실패 ${c.os_ao_off || 0} · 스위치 응답 전 1.5초 ${c.os_ao_wait || 0} · 준비 시간 초과 ${c.os_auto_timeout || 0} · 다른 화면·딥링크 ${c.os_auto_route || 0} · 이미 열람 ${c.os_auto_used || 0} · 다른 시트·PRO·광고 ${c.os_auto_blocked || 0} · 카드 없음 ${c.os_auto_nocard || 0} · 저장 실패 ${c.os_auto_storage || 0}`);
    }
    const oneStockRows = rows.filter(([src]) => src === 'hard_gate_onestock');
    if (oneStockRows.length) {
      console.log(funnelHeader);
      oneStockRows.forEach(printFunnelRow);
    }
    console.log('\n── 기존 사용자 관문 (횟수) ──');
    console.log('체험 기본 선택/열림  ' + ['ios', 'android'].map(p =>
      `${p} ${counts[p].trial_default}/${agg.hard_gate_all?.[p]?.open || 0}`).join(' · '));
    for (const p of ['ios', 'android']) {
      const r = agg.hard_gate_all?.[p] || {};
      const skips = Object.entries(HG_ALL_SKIPS).map(([src, label]) => `${label} ${counts[p][`all_${src}`] || 0}`);
      console.log(`${p}  판정 시작 ${counts[p].hg_all_check || 0} · 열림 ${r.open || 0} · 버튼 ${r.cta || 0} · 결제 ${r.buy_ok || 0} · 복원 ${r.restore_ok || 0} · 코드 열기 ${r.code_open || 0} · 코드 PRO ${r.code_pro || 0} · 건너뜀 ${skips.join(' · ')}`);
      console.log(`     같은 화면·포그라운드 추가 판정 ${counts[p].hg_same_fg || 0} (시작에 포함) · 시트 준비 ${counts[p].all_hg_ready || 0} (12/20~, 열림과 중복)`);
      console.log('     준비 이후  ' + Object.entries(HG_READY_RESULTS).map(([src, label]) => `${label} ${counts[p][src] || 0}`).join(' · '));
      if (p === 'android') console.log(`     1.5초 뒤 첫 화면 CTA(첫 동작 전) 중앙 적중/비활성/잘림/중앙 가림 ${HG_ALL_CTA.map(stage => counts[p][stage] || 0).join('/')}`);
      console.log(`     아직인 이유(보임 ${counts[p].gate_ask_show || 0})  ` + Object.entries(GATE_ASK_REASONS).map(([src, label]) => `${label} ${counts[p][src] || 0}`).join(' · '));
      printAdPass(p, 'hard_gate_all');
    }
    const reasons = Object.entries(adPassCodes).sort(([a], [b]) => a.localeCompare(b));
    console.log('광고 하루 이용 실패 코드 (신규·기존 합계)  ' + (reasons.map(([k, n]) => `${k} ${n}`).join(' · ') || '기록 없음'));
  }

  // ★11/26 웜 블프 카드 준비(lib/app/warmBf warmBfWhy · WarmBfGate loadWarm) — 준비 시작 대비 카드 준비됨·안 된 이유(iOS 운영만)
  //   + 정가 페이월 블프 연간 카드(bf_pw) 보임 → 결제 단추 → 애플 창 → 복귀 확인 · 블프 1회 시트·줄의 단추(cta, 11/26~)
  {
    const wbKeys = [];
    for (const d of dates) for (const p of ['ios', 'android']) {
      for (const s of WB_SRCS) wbKeys.push([`${ns}:wb_why:${s}:${p}:${d}`, p, s]);
      for (const st of ['open', 'cta', 'code_open', 'code_pro']) wbKeys.push([`${ns}:${st}:bf_pw:${p}:${d}`, p, `${st}:bf_pw`]);
      for (const src of ['bf_sheet', 'bf_line']) for (const st of ['open', 'cta']) wbKeys.push([`${ns}:${st}:${src}:${p}:${d}`, p, `${st}:${src}`]);
      for (const src of ['bf_sy', 'bf_sm']) for (const st of ['code_open', 'code_pro']) wbKeys.push([`${ns}:${st}:${src}:${p}:${d}`, p, `${st}:${src}`]);
      for (const src of ['warm_bf', 'warm_bf_plans']) wbKeys.push([`${ns}:open:${src}:${p}:${d}`, p, `open:${src}`]);
    }
    const wbVals = await mget(wbKeys.map((k) => k[0]), KEY, miss);
    const wb = {};
    wbKeys.forEach(([, p, s], i) => { const n = Number(wbVals[i]) || 0; const r = (wb[p] ||= {}); r[s] = (r[s] || 0) + n; });
    console.log(`\n── 블프 결제 화면 (최근 ${DAYS}일 · 횟수 · 웜 준비 이유·정가 페이월 블프 카드·블프 시트 단추는 11/26 배포 뒤부터) ──`);
    const r = wb.ios || {};
    const outs = WB_SRCS.filter((s) => s !== 'wb_try' && s !== 'wb_ok');
    console.log(`ios  웜 카드 준비 시작 ${r.wb_try || 0} → 준비됨 ${r.wb_ok || 0} → 보임 자동 ${r['open:warm_bf'] || 0} · 요금제 탭 ${r['open:warm_bf_plans'] || 0}`);
    if (r.wb_try || outs.some((s) => r[s])) console.log('   └ 안 된 이유  ' + outs.map((s) => `${WB_KO[s]} ${r[s] || 0}`).join(' · '));
    console.log(`ios  정가 페이월 블프 연간 카드  보임 ${r['open:bf_pw'] || 0} → 결제 단추 ${r['cta:bf_pw'] || 0} → 애플 창 ${r['code_open:bf_pw'] || 0} → 복귀 확인(새 PRO·갱신 켜짐) ${r['code_pro:bf_pw'] || 0}`);
    console.log(`ios  블프 1회 시트 열림 ${r['open:bf_sheet'] || 0} → 단추 ${r['cta:bf_sheet'] || 0} · 블프 줄 시트 ${r['open:bf_line'] || 0} → 단추 ${r['cta:bf_line'] || 0}  (단추 → 애플 창: 연간 ${r['code_open:bf_sy'] || 0}·월간 ${r['code_open:bf_sm'] || 0} → 복귀 확인 연간 ${r['code_pro:bf_sy'] || 0}·월간 ${r['code_pro:bf_sm'] || 0})`);
  }

  // ★11/20 광고 잠금해제(1시간·앱 전역 — ValueWall) — 주어진 횟수(기기·사용자 수 아님)와 같은 기간 게이트 페이월
  {
    const rwKeys = [];
    for (const d of dates) for (const p of ['ios', 'android']) {
      for (const s of ['value_wall', 'ad_modal', 'rw_more']) rwKeys.push([`${ns}:reward_ok:${s}:${p}:${d}`, p, s]);
      for (const s of ['rw_open', 'rw_cta', 'rw_buy']) rwKeys.push([`${ns}:rw_then:${s}:${p}:${d}`, p, s]);
      for (const s of ['gate_first', 'ad_nofill']) for (const st of ['open', 'buy_ok']) rwKeys.push([`${ns}:${st}:${s}:${p}:${d}`, p, `${st}:${s}`]);
    }
    const rwVals = await mget(rwKeys.map((k) => k[0]), KEY, miss);
    const rw = {};
    rwKeys.forEach(([, p, s], i) => { const n = Number(rwVals[i]) || 0; const r = (rw[p] ||= {}); r[s] = (r[s] || 0) + n; });
    console.log(`\n── 광고 잠금해제 (최근 ${DAYS}일 · 횟수 · 11/20 배포 뒤부터 · 11/20 오후부터 «한 편 = 누른 잠금 하나만 1시간») ──`);
    for (const p of ['ios', 'android']) {
      const r = rw[p] || {};
      console.log(`${p}  보상형 광고 끝까지 봄 ${r.value_wall || 0} · 대체 30초 창 ${r.ad_modal || 0} · 게이트 하루 첫 탭 페이월 ${r['open:gate_first'] || 0}(결제 ${r['buy_ok:gate_first'] || 0}) · 광고 없음 페이월 ${r['open:ad_nofill'] || 0}(결제 ${r['buy_ok:ad_nofill'] || 0})`);
      console.log(`   └ 다른 잠금이 이미 열린 채 또 엶 ${r.rw_more || 0} · 해제 뒤 24시간 안 첫 페이월 열림 ${r.rw_open || 0} · 구매 버튼 ${r.rw_cta || 0} · 결제 성공(체험 포함) ${r.rw_buy || 0}`);
    }
  }

  // ★11/20 스토어 평점 요청(lib/app/reviewBeacon) — 횟수(기기 수 아님). rv_ask = OS 평점 API 를 «요청»한 횟수(OS 가 실제로 보였는지는 알 수 없다)
  {
    const rvKeys = [];
    for (const d of dates) for (const p of ['ios', 'android']) {
      for (const s of ['rv_yes', 'rv_no']) rvKeys.push([`${ns}:rv_cap:${s}:${p}:${d}`, p, 'rv_cap', s]);
      for (const st of ['rv_ask', 'rv_block']) for (const s of RV_MOMENTS) rvKeys.push([`${ns}:${st}:${s}:${p}:${d}`, p, st, s]);
      for (const s of RV_WHYS) rvKeys.push([`${ns}:rv_why:${s}:${p}:${d}`, p, 'rv_why', s]);
      rvKeys.push([`${ns}:active:app:${p}:${d}`, p, 'active', 'app']);
    }
    const rvVals = await mget(rvKeys.map((k) => k[0]), KEY, miss);
    const rv = {}; // plat → "stage:src" → n
    rvKeys.forEach(([, p, st, s], i) => { const n = Number(rvVals[i]) || 0; if (n) { const r = (rv[p] ||= {}); r[`${st}:${s}`] = (r[`${st}:${s}`] || 0) + n; } });
    console.log(`\n── 스토어 평점 요청 (최근 ${DAYS}일 · 횟수 · 11/20 배포 뒤부터 · 요청 = OS API 호출, 표시 여부는 OS 가 정함) ──`);
    for (const p of ['ios', 'android']) {
      const g = (st, s) => rv[p]?.[`${st}:${s}`] || 0;
      const ask = RV_MOMENTS.reduce((a, s) => a + g('rv_ask', s), 0);
      const blk = RV_MOMENTS.reduce((a, s) => a + g('rv_block', s), 0);
      console.log(`${p}  플러그인 있음 ${g('rv_cap', 'rv_yes')} · 없음 ${g('rv_cap', 'rv_no')} (기기·일, 같은 기간 활성 ${g('active', 'app')}) · 요청 ${ask} · 못 부름 ${blk}`);
      const moments = RV_MOMENTS.filter((s) => g('rv_ask', s) || g('rv_block', s));
      if (moments.length) console.log('   └ 순간별(요청/못 부름)  ' + moments.map((s) => `${RV_KO[s]} ${g('rv_ask', s)}/${g('rv_block', s)}`).join(' · '));
      const whys = RV_WHYS.filter((s) => g('rv_why', s));
      if (whys.length) console.log('   └ 못 부른 이유          ' + whys.map((s) => `${RV_KO[s]} ${g('rv_why', s)}`).join(' · '));
    }
  }

  // 체험 안내 집계 — 동의 완료율·실제 유료 전환율과 구분한다.
  console.log('\n── 체험 종료 안내 (횟수 · 고유 사용자/동의 완료/유료 갱신 아님) ──');
  for (const platform of ['ios', 'android']) {
    const counts = {};
    for (const stage of TRIAL_STAGES) {
      const values = await mget(dates.map((day) => `${ns}:${stage}:trial_notice:${platform}:${day}`), KEY, miss);
      counts[stage] = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
    }
    console.log(`${platform}  표시 ${counts.trial_notice_show} · 관리 탭 ${counts.trial_notice_manage} · 7일 숨김 ${counts.trial_notice_snooze} · 관리 탭/표시 ${pct(counts.trial_notice_manage, counts.trial_notice_show)}`);
  }

  console.log(await paidRenewalRow(ns, dates, (keys) => mget(keys, KEY, miss)));
  {
    const n = await mget(ANNUAL_SW_STAGES.flatMap((stage) => dates.map((day) => `${ns}:${stage}:paid_renewoff:ios:${day}`)), KEY, miss);
    const sum = (from) => n.slice(from, from + dates.length).reduce((a, v) => a + (Number(v) || 0), 0);
    console.log(`아이폰 유료 월간 → 연간 안내 · 표시 ${sum(0)} · App Store 열기 ${sum(dates.length)}`);
  }
  for (const platform of ['ios', 'android']) {
    const n = await mget(BILL_FIX_STAGES.flatMap((stage) => dates.map((day) => `${ns}:${stage}:paid_renewoff:${platform}:${day}`)), KEY, miss);
    const sum = (from) => n.slice(from, from + dates.length).reduce((a, v) => a + (Number(v) || 0), 0);
    console.log(`결제 실패 안내 ${platform} · 표시 ${sum(0)} · 결제 수단 확인 ${sum(dates.length)}`);
  }

  // ★11/11 trial_off = 마지막 3일(D-3) · trial_off_early = 갱신 끈 직후 1회
  for (const [src, label] of [['trial_off', '갱신 끈 체험 안내 · 마지막 3일'], ['trial_off_early', '갱신 끈 체험 안내 · 끈 직후 1회'], ['trial_off_bf', '갱신 끈 체험 안내 · 블프 이어가기 1회(11/27~)']]) {
    console.log(`\n── ${label} (횟수 · 유료 갱신 아님) ──`);
    for (const platform of ['ios', 'android']) {
      const counts = {};
      for (const stage of TRIAL_OFF_STAGES) {
        const values = await mget(dates.map((day) => `${ns}:${stage}:${src}:${platform}:${day}`), KEY, miss);
        counts[stage] = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
      }
      console.log(`${platform}  표시 ${counts.trial_off_show} · 요금제 탭 ${counts.trial_off_plans} · 관리 탭 ${counts.trial_off_manage} · 닫기 ${counts.trial_off_close} · 만료 ${counts.trial_off_expired}`);
    }
  }

  // ★11/27 갱신 끈 체험 안내 안 블프 줄(tk_bf*) · 그 시트가 보일 때 체험 중 사용일 묶음(tk_use — D-3·블프 이어가기만)
  {
    const keys = [];
    for (const day of dates) {
      for (const [st, sr] of [['open', 'tk_bf'], ['cta', 'tk_bf'], ['cta', 'tk_bf_m'], ['code_open', 'tk_bf'], ['code_open', 'tk_bf_m'], ['code_pro', 'tk_bf'], ['code_pro', 'tk_bf_m'], ['tk_use', 'tk_u0'], ['tk_use', 'tk_u2'], ['tk_use', 'tk_u5']]) keys.push([`${ns}:${st}:${sr}:ios:${day}`, `${st}|${sr}`]);
    }
    const vals = await mget(keys.map((k) => k[0]), KEY, miss);
    const c = {};
    keys.forEach(([, k], i) => { c[k] = (c[k] || 0) + (Number(vals[i]) || 0); });
    const g = (k) => c[k] || 0;
    console.log(`\n── 갱신 끈 체험 안내 안 블프 줄 (iOS · 횟수 · 11/27 배포 뒤부터) ──`);
    console.log(`ios  블프 줄 보임 ${g('open|tk_bf')} → 단추 연간 ${g('cta|tk_bf')}·월간 ${g('cta|tk_bf_m')} → 애플 창 연간 ${g('code_open|tk_bf')}·월간 ${g('code_open|tk_bf_m')} → 복귀 «자동 갱신 켜짐» 연간 ${g('code_pro|tk_bf')}·월간 ${g('code_pro|tk_bf_m')}`);
    console.log(`     체험 중 사용일(D-3·블프 이어가기 시트가 보일 때)  0~1일 ${g('tk_use|tk_u0')} · 2~4일 ${g('tk_use|tk_u2')} · 5일+ ${g('tk_use|tk_u5')}`);
  }

  // ★11/18 체험자 알림 다시 묻기 — 시트 보임 → [알림 켜기] → OS 허용·거절(밀어 닫음·모름은 켜기 − 허용 − 거절) · [나중에]
  console.log('\n── 체험자 알림 다시 묻기 (횟수 · 기기당 1회 · 유료 전환 아님) ──');
  for (const src of TRIAL_PUSH_SRCS) {
    for (const platform of ['ios', 'android']) {
      const counts = {};
      for (const stage of TRIAL_PUSH_STAGES) {
        const values = await mget(dates.map((day) => `${ns}:${stage}:${src}:${platform}:${day}`), KEY, miss);
        counts[stage] = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
      }
      console.log(`${src === 'tpush_ai' ? '첫 AI 한 줄' : '다음 날 실행'} ${platform}  보임 ${counts.trial_push_shown} · 켜기 ${counts.trial_push_accept} (${pct(counts.trial_push_accept, counts.trial_push_shown)}) · OS 허용 ${counts.trial_push_os_granted} · OS 거절 ${counts.trial_push_os_denied} · 나중에 ${counts.trial_push_dismiss}`);
    }
  }

  for (const platform of ['ios', 'android']) {
    const total = async keys => {
      const before = miss.n;
      const values = await mget(keys, KEY, miss);
      return miss.n === before ? values.reduce((sum, v) => sum + (Number(v) || 0), 0) : '미조회';
    };
    const shown = await total(TABLE_SRCS.flatMap(src => dates.map(day => `${ns}:open:${src}:${platform}:${day}:remind_line:1`)));
    const taps = [];
    for (const step of ['d1', 'd5']) taps.push(await total(dates.map(day => `${ns}:push_open:push_trial_${step}:${platform}:${day}`)));
    console.log(`${platform}  체험 종료 알림 약속 노출 ${shown} · 첫날 알림 탭 ${taps[0]} · 종료 전 알림 탭 ${taps[1]}`);
  }

  // Walk ET calendar labels from midnight UTC, so a 23h/25h ET day cannot omit or duplicate a cohort.
  const anchor = Date.parse(dates[0] + 'T00:00:00Z');
  const cohorts = Array.from({ length: DAYS }, (_, i) => new Date(anchor - i * 864e5).toISOString().slice(0, 10));
  console.log(await return2Row(ns, cohorts, KEY, miss));
  console.log(await earnPushRow(ns, dates, (keys, misses) => mget(keys, KEY, misses), miss));
  console.log(await newbiePushRow(ns, dates, KEY, miss));
  console.log(await newbieD2PushRow(ns, dates, KEY, miss));

  // ★11/27 혜택·할인 알림(광고성 푸시) 동의 한 번 묻기 — 카드 보임 → [받기](저장됨)·[괜찮아요] · 설정 토글(open promo_on·promo_off)도 같이
  console.log('\n── 혜택·할인 알림 동의 묻기 (횟수 · 기기당 1번 + 거절 30일 뒤 1번 · 설정 토글 포함) ──');
  for (const platform of ['ios', 'android']) {
    const parts = [];
    const tot = { promo_ask_show: 0, promo_ask_yes: 0, promo_ask_no: 0 };
    for (const src of PROMO_ASK_SRCS) {
      const c = {};
      for (const stage of PROMO_ASK_STAGES) {
        const values = await mget(dates.map((day) => `${ns}:${stage}:${src}:${platform}:${day}`), KEY, miss);
        c[stage] = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
        tot[stage] += c[stage];
      }
      if (c.promo_ask_show || c.promo_ask_yes || c.promo_ask_no) parts.push(`${src} ${c.promo_ask_show}→${c.promo_ask_yes}/${c.promo_ask_no}`);
    }
    const st = {};
    for (const src of ['promo_on', 'promo_off']) {
      const values = await mget(dates.map((day) => `${ns}:open:${src}:${platform}:${day}`), KEY, miss);
      st[src] = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
    }
    console.log(`${platform}  보임 ${tot.promo_ask_show} · 받기 ${tot.promo_ask_yes} (${pct(tot.promo_ask_yes, tot.promo_ask_show)}) · 괜찮아요 ${tot.promo_ask_no} · 설정 켬 ${st.promo_on} · 설정 끔 ${st.promo_off}${parts.length ? `  (언어·회차 보임→받기/괜찮아요: ${parts.join(' · ')})` : ''}`);
  }

  console.log('\n── 해지 사유 (횟수 · 무응답 포함, 고유 사용자 아님) ──');
  // 플랫폼×단계×날짜를 한 번의 mget 으로(요청 1회)
  const reasonKeys = [];
  for (const platform of PLATS) for (const stage of CANCEL_REASON_STAGES) for (const day of dates) reasonKeys.push([`${ns}:${stage}:other:${platform}:${day}`, platform, stage]);
  const reasonVals = await mget(reasonKeys.map((k) => k[0]), KEY, miss);
  const reasonCounts = {};
  reasonKeys.forEach(([, platform, stage], i) => {
    const row = (reasonCounts[platform] ||= {});
    row[stage] = (row[stage] || 0) + (Number(reasonVals[i]) || 0);
  });
  for (const platform of PLATS) {
    const counts = reasonCounts[platform] || {};
    console.log(`${platform}  ${CANCEL_REASON_STAGES.map((stage) => `${stage.slice(14)} ${counts[stage] || 0}`).join(' · ')}`);
  }

  console.log('\n── 가격 응답 첫 달 할인 (노출 · 구매 버튼 · 결과) ──');
  const priceKeys = [];
  for (const platform of PLATS) for (const src of ['trial_off', 'trial_expired_offer', 'codeuser_week', 'gate_exit_offer']) {
    if (src === 'gate_exit_offer' && platform !== 'android' && platform !== 'ios') continue;   // 12/10 iOS 추가
    for (const stage of PRICE_OFFER_STAGES) for (const day of dates) priceKeys.push([`${ns}:${stage}:${src}:${platform}:${day}`, platform, src, stage]);
  }
  const priceVals = await mget(priceKeys.map(k => k[0]), KEY, miss);
  const priceCounts = {};
  priceKeys.forEach(([, platform, src, stage], i) => {
    const row = (priceCounts[`${platform} ${src}`] ||= {});
    row[stage] = (row[stage] || 0) + (Number(priceVals[i]) || 0);
  });
  for (const [label, counts] of Object.entries(priceCounts)) {
    if (label.endsWith(' codeuser_week') && !Object.values(counts).some(Boolean)) continue;
    console.log(label, PRICE_OFFER_STAGES.map(stage => `${stage.slice(12)} ${counts[stage] || 0}`).join(' · '));
  }
  const poKeys = [];
  for (const platform of PLATS) for (const src of Object.keys(PO_SKIPS)) for (const day of dates) poKeys.push([`${ns}:price_offer_skip:${src}:${platform}:${day}`, platform, src]);
  const poVals = await mget(poKeys.map(k => k[0]), KEY, miss);
  const poCounts = {};
  poKeys.forEach(([, platform, src], i) => { const row = (poCounts[platform] ||= {}); row[src] = (row[src] || 0) + (Number(poVals[i]) || 0); });
  for (const [platform, row] of Object.entries(poCounts)) {
    if (!Object.values(row).some(Boolean)) continue;
    console.log(`${platform} 가격 응답인데 할인 못 보인 이유(12/21~)  ` + Object.entries(PO_SKIPS).map(([src, label]) => `${label} ${row[src] || 0}`).join(' · '));
  }

  // ③ 스마트링크 «어디서 왔나»
  const tags = allTags();
  const refKeys = [];
  for (const app of REF_APPS) for (const t of tags) for (const d of dates) refKeys.push([`${rns}:${app}:${t}:${d}`, app, t]);
  const refVals = await mget(refKeys.map((k) => k[0]), KEY, miss);
  const ref = {}; // "app from" → bucket → {ios, android, desktop}
  refKeys.forEach(([, app, t], i) => {
    const b = refVals[i];
    if (!b || typeof b !== 'object') return;
    for (const [f, n] of Object.entries(b)) {
      const [dev, bucket] = f.split('|');
      const row = ((ref[`${app} ${t}`] ||= {})[bucket] ||= { ios: 0, android: 0, desktop: 0 });
      if (dev in row) row[dev] += Number(n) || 0;
    }
  });
  console.log(`\n── ③ 스마트링크 «어디서 왔나» (앱 from · 유입분류 · 폰 먼저) ──`);
  const groups = Object.entries(ref).map(([g, byB]) => {
    const phone = Object.values(byB).reduce((a, r) => a + r.ios + r.android, 0);
    const all = Object.values(byB).reduce((a, r) => a + r.ios + r.android + r.desktop, 0);
    return { g, byB, phone, all };
  }).sort((a, b) => b.phone - a.phone || b.all - a.all);
  if (!groups.length) console.log('(기록 없음 — 배포 뒤부터 쌓인다)');
  for (const { g, byB, phone, all } of groups) {
    console.log(`${g}  — 폰 ${phone} / 전체 ${all}`);
    for (const [bucket, r] of Object.entries(byB).sort((a, b) => (b[1].ios + b[1].android) - (a[1].ios + a[1].android) || b[1].desktop - a[1].desktop)) {
      console.log('   ' + pad(bucket, 14) + `iOS ${lpad(r.ios, 4)} · 안드 ${lpad(r.android, 4)} · PC ${lpad(r.desktop, 4)}`);
    }
  }
  console.log('\n' + (await installRows(ns, dates, tags, (keys, misses) => mget(keys, KEY, misses), miss)).join('\n'));
  console.log('\n· 분해표(버전·코드·유입)는 get+set 이라 같은 순간 요청이 겹치면 본표 합계보다 조금 작을 수 있다(기존 클릭 카운터와 같은 방식).');
  if (miss.n) console.log(`⚠ 못 읽은 키 ${miss.n}개 — 위 숫자는 «최소값»이다(프록시 응답 실패).`);
}

async function paidRenewalRow(ns, dates, read) {
  const keys = PAID_OFF_STAGES.flatMap(stage => ['ios', 'android'].flatMap(platform =>
    dates.map(day => `${ns}:${stage}:paid_renewoff:${platform}:${day}`)));
  const values = await read(keys);
  const width = dates.length * 2;
  const counts = PAID_OFF_STAGES.map((_, i) => values.slice(i * width, (i + 1) * width).reduce((sum, v) => sum + (Number(v) || 0), 0));
  const [show, manage, on] = counts;
  return `유료 월간 갱신 꺼짐 · 표시 ${show} · 관리 탭 ${manage} · 복귀 후 갱신 켜짐 ${on}`;
}

module.exports = { installRows, gateOfferRows, trialRouteRow, trialDropRow, s1Row, earnPushRow, restoreTrialRow, playRetryRow, PLAY_RETRY_MORE_SRCS, reverse24Row, day0Row, gatePurchaseRows, funnelTotalRows, paidRenewalRow, gateReceiptRow, androidFirstOpenRow, return2Row, playNoticeRows, payMarketRows, sandboxRow, legalFirstShowRow, newbiePushRow, newbieD2PushRow, androidLegalRows, androidCancelRows, paywallCtaRows, FIRST_ACTIONS, STAGES, SRCS, PLATS, REF_APPS, ONB_STAGES, ONB_SRCS, RV_STAGES, RV_SRCS };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
