'use client';

// ============================================================================
// ProPaywall — 구독(광고제거) 결제 «전에» 보여주는 화면.
// ----------------------------------------------------------------------------
// 왜 이 화면이 따로 있나: 설정 행에서 곧장 purchase() 를 부르면 애플 3.1.2
// (「이 디자인은 혼란스럽다」)와 Play 의 구독 고지 요건에 그대로 걸린다.
// 결제 버튼을 누르기 «전에» 아래가 한 화면에 다 보여야 한다:
//   ① 상품명 ② 기간 ③ 가격 ④ 무엇이 포함되는지
//   ⑤ 자동갱신·해지 안내 ⑥ 구매 복원 ⑦ 이용약관·개인정보처리방침 링크
//   ⑧ 닫기 컨트롤 — 첫 페인트에 보이고 44×44 이상 (Play 요건)
//
// ⚠️ 가격은 «스토어가 준 현지화 문자열»만 쓴다(offers[].priceString).
//    "$9.99" 를 하드코딩하면 통화·세금이 다른 나라에서 거짓말이 되고
//    가격표시 의무 위반이다. 오퍼를 못 받으면 결제 버튼을 비활성화한다.
//
// ⚠️ 무료체험은 «의도적으로» 넣지 않는다. 애플이 2026-01 부터 트라이얼
//    페이월을 3.1.2 로 대량 반려한다(명시 CTA + 3행 타임라인 + 5일차 알림
//    실발송이 요건). 월정액만 내보내면 요건이 단순해진다.
//    근거: .agent/SUBSCRIPTION-STATUS.md
//    ★11/16 대표 «매출» 지시로 스토어 소개 오퍼(7일 무료 체험)를 켠다 — 3.1.2 요건대로
//    «체험 자격이 확인된 플랜 카드»에서만(토글 아님) 명시 CTA(«7일 무료로 시작») + 버튼 바로 위
//    «오늘 무료 → 날짜·가격·주기 자동 결제 · 언제든 해지» 한 줄 + 고지문(24시간 전 해지)을 그린다.
//    종료 전 알림 약속은 스위치·등록 토큰·기기 권한·실제 7일 상품이 확인될 때만 표시한다.
// ============================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { holdReoffer } from '@/lib/app/reofferPriority';
import { useRouter } from 'next/navigation';
import s from './ProPaywall.module.css';
import { PlayRetrySheet } from './PlayRetrySheet';
import { usePlayRetry } from './usePlayRetry';
import { useRestoreTrialFocus } from './useRestoreTrialFocus';
import { playDiscountId } from '@/lib/app/playRetry';
import { TrialReminderLine } from './TrialReminderLine';
import { GateAskCard } from './GateAskCard';

const TRUST_LINE = {
  ko: '오늘은 결제되지 않아요',
  en: 'No charge today',
  ja: '本日のお支払いなし',
} as const;
import { IndiaPrepaidCard } from './IndiaPrepaidCard';
import redeemStyles from './RedeemCodeLink.module.css';
import { useProStatus } from '@/hooks/useProStatus';
import type { useGateExitOffer } from './useGateExitOffer';
import type { useHardGateReward } from './useHardGateReward';
import { existingGateCtaState, observePaywallCta, type CtaObservation } from '@/lib/app/paywallCtaVisibility';
import { beginPaymentSheetRequest } from '@/lib/app/paymentSheetActivity';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { CODE_MISS_INLINE_CLEAR_EVENT, CODE_MISS_INLINE_EVENT, type CodeMissInlineDetail } from '@/lib/app/codeMissInline';
import { currentOneStock, oneStockCopy, type AskAction } from '@/lib/app/oneStock';
import { gateReceiptCopy } from '@/lib/app/gateReceiptCopy';
import { GATE_AD_BACK, GATE_VALUE_BRIDGE, type GateValue } from '@/lib/app/gateValue';
import { adPassUsedBefore } from '@/lib/app/hardGateAdPass';
import { type Day0Route, isMorePlayRetrySource, isPlayNoticeSource, type PlayNoticeArm, isGateValueSurface, type FirstAction, type GateVariant, type GateOffer, type FunnelSrc } from '@/lib/app/funnelSchema';
import type { PlanId } from '@/config/iap';
import { hardGateOfferEvent } from '@/lib/app/hardGateOffer';
import { couponGuide } from '@/lib/app/couponGuide';
import { PLAY_NOTICE_COPY, playNoticeSeenRuns, readPlayNoticeArm } from '@/lib/app/playNotice';
import { shellPlatform } from '@/lib/app/legalOneTap';
import { trialDefaultPlan } from '@/lib/app/annualTrialDefault';
import { annualSavePct, paywallSelection, planFineLine, type PaywallPlan } from '@/lib/app/proPlans';
import { codeuserWeekCopy, expiredOfferCopy, type ExpiredOfferView } from '@/lib/app/expiredOffer';
import { claimPriceOffer } from '@/lib/app/priceOffer';
import type { PreparedPriceOffer } from '@/services/priceOffer';
import type { ExpiredOffer, PlanOffer } from '@/services/revenueCat';

export type { PaywallPlan };

// 퍼널 측정 — 첫 화면 번들에 싣지 않는다(동적 import). 실패해도 페이월 동작과 무관.
const funnel = () => import('@/lib/app/funnel');
import { FREE_LIMIT, MAX_ITEMS } from '@/lib/app/watchlist';
import { WATCHLIST_CHIP_TIERING } from '@/lib/app/watchlistFlags';
import { RedeemCodeLink } from './RedeemCodeLink';
import { markSessionError } from '@/lib/app/ratingMoments';
import { reportGateOpen, retainedGateRuns } from '@/lib/app/hardGateReach';
import { activeHardGateRun } from '@/lib/app/hardGate';
import { hardGateRuns, hardGateRunSrc, openedHardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
// 회차별 fr_judge(hg_runN) 1회 — 같은 회차 재마운트 중복 방지(12/7)
const judgedHardGateRuns = new WeakSet<object>();
// 같은 회차의 재마운트에서도 첫 카드 렌더링 기준으로 노출과 버튼을 집계한다.
type GateDetail = { locale?: PaywallLocale; variant?: GateVariant; rcpt?: 1 };
const gateRunDetails = new WeakMap<HardGateRun, GateDetail>();
const openedS1Runs = new WeakSet<HardGateRun>();
import { goToWatchlistAfterTrial, purchaseWithTrialStart } from '@/lib/app/trialStartWatchlist';
import { wlUI } from '@/lib/app/watchlistUI';
import { afterSheetHistory } from '@/components/app/watchlist/BottomSheet';
import { notePaywallOpened } from '@/lib/app/trialAnnounce';
import { paywallMounted } from '@/lib/app/paywallPresence';
import { BF_PW_LATE_MS, bfDefaultSelected, bfPaywallCard, bfPwCachedOn, bfPwCopy, bfPwSwitch } from '@/lib/app/bfPaywall';
import { previewFlag } from '@/lib/app/proEntitlement';

type PaywallLocale = 'ko' | 'en' | 'ja';

/** 오퍼의 스토어 상품 식별자(미리보기 플랜엔 없음 → '') */
const productIdOf = (p: unknown) => ((p as { pkg?: { product?: { identifier?: string } } } | null | undefined)?.pkg?.product?.identifier) ?? '';

const CODE_MISS_INTRO = {
  ko: (d: number) => `코드가 적용되지 않았나요? 대신 PRO 전체를 ${d}일 무료로 써 보세요.`,
  en: (d: number) => `Code didn't work? Try all of PRO free for ${d} days instead.`,
  ja: (d: number) => `コードが使えませんでしたか？代わりにPROの全機能を${d}日間無料でお試しください。`,
};

const COPY: Record<PaywallLocale, {
  close: string;
  eyebrow: string;
  title: string;
  lede: string;
  benefits: string[];
  /** «내 종목» 혜택 한 줄(«내 종목 100개») — 무료 한도(5)를 넘기는 유일한 길이 PRO 다. PRO 도 기기 상한 MAX_ITEMS 까지다 */
  watchlist: string;
  /** 칩 차등(WATCHLIST_CHIP_TIERING)이 켜졌을 때만 쓰는 «내 종목» 혜택 줄 — «행마다 칩 2개» 포함 */
  watchlistChips: string;
  /** «내 종목»에서 열렸을 때의 광고 혜택 한 줄(시트의 «광고 없음»과 같은 말) */
  noAds: string;
  /** 알림 혜택 한 줄 — NEXT_PUBLIC_WATCHLIST_ALERTS 가 켜졌을 때만 그린다 */
  alerts: string;
  /** «내 종목»에서 열렸을 때(무료 한도·PRO 카드) — 방금 본 시트와 같은 말(제목 + 트리거 한 줄)로 이어 간다 */
  watchlistTitle: string;
  watchlistLede: string;
  /** 알림(벨)에서 열렸을 때 — 알림 플래그가 켜진 빌드에서만 */
  alertsTitle: string;
  alertsLede: string;
  /** «내 종목»·알림에서 열렸을 때의 버튼 — 시트의 «PRO 시작하기»와 같은 말 */
  ctaPro: string;
  beforeTag: string;
  afterTag: string;
  adLabel: string;
  perMonth: string;
  cta: string;
  ctaBusy: string;
  unavailable: string;
  renewNote: string;
  manageNote: string;
  restore: string;
  restoring: string;
  restored: string;
  nothingToRestore: string;
  /** 12/19 체험 화면에서 복원할 구매가 없을 때 — 바로 위 체험 버튼으로 잇는다(iOS 신규 관문 7일 열림 23 중 복원 시도 15·복원 0·체험 버튼 1) */
  nothingToRestoreTrial: (days: number) => string;
  failed: string;
  terms: string;
  privacy: string;
  and: string;
  /** ★11/9 연간·평생 카드(스토어가 그 패키지를 내려줄 때만 보인다) */
  plansLabel: string;
  planMonthly: string;
  planAnnual: string;
  planLifetime: string;
  perYear: string;
  /** 연간 할인율 배지 — 월간·연간 «스토어 숫자 가격»으로 계산(같은 통화일 때만) */
  save: (pct: number) => string;
  /** 연간 «월 환산» — 스토어가 준 현지 문자열(pricePerMonthString)을 끼워 넣는다 */
  monthlyEq: (price: string) => string;
  lifetimeSub: string;
  renewAnnual: string;
  lifetimeNote: string;
  lifetimeManage: string;
  /** ★11/11 체험 종료 안내(TrialRenewalOffNotice)에서 열렸을 때 — 이미 PRO(체험 중)인 사람에게 «계속 쓰기» */
  trialTitle: string;
  trialLede: string;
  ctaKeep: string;
  /** ★11/16 무료 체험(스토어 소개 오퍼 — 자격 확인된 플랜만) */
  ctaTrial: (days: number) => string;
  trialBadge: (days: number) => string;
  /** 버튼 바로 위 한 줄 — 체험 기간·첫 결제 날짜·가격·주기·해지 */
  trialTerms: (days: number, price: string, plan: PlanId) => string;
  /** 고지문(자동 갱신·24시간 전 해지) — 체험이 적용되는 플랜일 때 planFineLine 자리 */
  trialFine: (days: number, price: string, plan: PlanId) => string;
  /** 첫 실행 페이월 머리(trialHead) */
  trialHeadTitle: (days: number) => string;
  trialHeadLede: string;
  /** ★11/16 밤 기존 무료 사용자 1회 안내(trial_announce) — 머리 위 한 줄(눈썹 자리). 체험이 적용될 때만 */
  trialAnnounceEyebrow: string;
  /** 체험 화면의 가치 3줄. 다른 페이월의 짧은 watchlist 라벨과 별도로 번역한다. */
  trialVals: [string, string];
  trialWatchlist: string;
  /** ★11/19 체험 일정 3단(오늘 · 종료 24시간 전까지 해지 · N일 뒤 결제) — 버튼 바로 위. place = 해지하는 곳(스토어별) */
  trialSteps: (days: number, price: string, plan: PlanId, place: string) => [string, string][];
  /** 해지하는 곳 — iOS·안드·모름(웹 미리보기) */
  cancelPlace: { ios: string; android: string; other: string };
}> = {
  ko: {
    close: '닫기',
    eyebrow: 'SIGNUM PRO',
    title: '잠긴 분석이 바로 열립니다',
    lede: '광고를 보지 않아도 되고, 광고도 없습니다.',
    benefits: [
      'AI 종목 분석·퀀트 시그널·기관 보유가 바로 열림',
      '대가 렌즈 순위 10위까지(무료는 3위)',
      '배너·전면 광고 전부 제거',
    ],
    watchlist: `내 종목 ${MAX_ITEMS}개`,
    watchlistChips: `내 종목 ${MAX_ITEMS}개 · 행마다 인사이트 칩 2개`,
    noAds: '광고 없음',
    alerts: '내가 정한 가격 레벨 알림 · 종목당 5개',
    watchlistTitle: `PRO로 ${MAX_ITEMS}종목까지`,
    watchlistLede: `무료는 ${FREE_LIMIT}종목까지`,
    alertsTitle: '정한 가격에 닿으면 푸시로',
    alertsLede: '담은 종목이 내가 정한 가격(종목당 5개)을 넘거나 내려가면 알려 드립니다. 최대 100종목 · 광고도 없습니다.',
    ctaPro: 'PRO 시작하기',
    beforeTag: '지금',
    afterTag: 'PRO',
    adLabel: '광고',
    perMonth: '월',
    cta: 'PRO로 바로 열기',
    ctaBusy: '처리 중…',
    unavailable: '지금은 구매할 수 없습니다',
    renewNote: '매월 자동 갱신됩니다. 언제든 해지할 수 있고, 해지하면 남은 기간까지 이용됩니다.',
    manageNote: '해지는 기기의 구독 관리 화면에서 합니다.',
    restore: '구매 복원',
    restoring: '복원 중…',
    restored: '복원되었습니다',
    nothingToRestore: '복원할 구매가 없습니다',
    nothingToRestoreTrial: (d) => `복원할 구매가 없습니다. 처음이시면 위 «${d}일 무료로 시작»으로 바로 열 수 있어요 — 체험 종료 24시간 전까지 해지하면 결제되지 않습니다.`,
    failed: '실패했습니다. 잠시 후 다시 시도해 주세요',
    terms: '이용약관',
    privacy: '개인정보처리방침',
    and: '·',
    plansLabel: '요금제 선택',
    planMonthly: '월간',
    planAnnual: '연간',
    planLifetime: '평생',
    perYear: '년',
    save: (pct) => `${pct}% 할인`,
    monthlyEq: (price) => `월 ${price}`,
    lifetimeSub: '한 번 결제, 계속 사용',
    renewAnnual: '1년 뒤 자동 갱신됩니다. 언제든 해지할 수 있고, 해지하면 남은 기간까지 이용됩니다.',
    lifetimeNote: '한 번 결제로 계속 사용합니다. 자동 갱신·추가 결제가 없습니다.',
    lifetimeManage: '다른 기기에서는 «구매 복원»으로 되살립니다.',
    trialTitle: '체험 뒤에도 PRO를 쓰려면',
    trialLede: '요금제를 고르면 지금처럼 계속 이용합니다.',
    ctaKeep: 'PRO 계속 쓰기',
    ctaTrial: (d) => `${d}일 무료로 시작`,
    trialBadge: (d) => `${d}일 무료 체험`,
    // 줄이 접혀도 «· 언제든 해지»만 홀로 떨어지지 않게 뒤 묶음은 붙는 공백(U+00A0)
    trialTerms: (d, price, plan) => `${d}일 무료 체험 후 ${plan === 'annual' ? '연' : '월'} ${price} 자동\u00a0결제\u00a0·\u00a0언제든\u00a0해지`,
    trialFine: (d, price, plan) => `오늘은 결제되지 않습니다. ${d}일 무료 체험이 끝나면 ${price}이 결제되고, 이후 ${plan === 'annual' ? '1년마다' : '매월'} 자동 갱신됩니다. 체험 종료 24시간 전까지 해지하면 요금이 청구되지 않습니다. 해지는 기기의 구독 관리 화면에서 합니다.`,
    trialHeadTitle: (d) => `PRO ${d}일 무료 체험`,
    trialHeadLede: '광고 없이 AI 종목 분석이 바로 열립니다. 체험 종료 24시간 전까지 해지하면 결제되지 않습니다.',
    trialAnnounceEyebrow: '새로 생긴 무료 체험',
    trialVals: ['주가가 움직인 이유와 위험 요인을 AI가 바로 해설', '종목별 AI 분석과 기관 보유 상세까지 모두 열림'],
    trialWatchlist: `관심 종목 ${MAX_ITEMS}개까지 한곳에서 추적`,
    trialSteps: (d, price, plan, place) => [
      ['오늘', 'PRO 전부 무료로 열림'],
      ['종료 24시간 전까지', `${place}에서 해지하면 결제\u00a0없음`],
      [`${d}일 뒤`, plan === 'annual' ? `${price}/년 결제 · 이후 매년 자동 갱신` : `월 ${price} 결제 · 이후 자동 갱신`],
    ],
    cancelPlace: { ios: 'App Store 구독 관리', android: 'Google Play 정기 결제', other: '기기의 구독 관리' },
  },
  en: {
    close: 'Close',
    eyebrow: 'SIGNUM PRO',
    title: 'Analysis, always unlocked',
    lede: 'No ad to watch first, and no ads after.',
    benefits: [
      'AI stock analysis, quant signals, institutional holdings open at once',
      'Investor Lenses: top 10 (free: top 3)',
      'Removes every banner and interstitial ad',
    ],
    watchlist: `${MAX_ITEMS}-stock watchlist`,
    watchlistChips: `${MAX_ITEMS}-stock watchlist · 2 insight chips per row`,
    noAds: 'No ads',
    alerts: 'Price-level alerts you set · 5 per stock',
    watchlistTitle: `Up to ${MAX_ITEMS} stocks with PRO`,
    watchlistLede: `Free plan: up to ${FREE_LIMIT} stocks`,
    alertsTitle: 'A push when your price is hit',
    alertsLede: 'Get notified when your stocks rise above or fall below the prices you set (5 per stock). Up to 100 stocks, and no ads.',
    ctaPro: 'Start PRO',
    beforeTag: 'Now',
    afterTag: 'PRO',
    adLabel: 'Ad',
    perMonth: 'month',
    cta: 'Unlock with PRO',
    ctaBusy: 'Working…',
    unavailable: 'Not available right now',
    renewNote: 'Renews automatically each month. Cancel anytime; access continues until the period ends.',
    manageNote: 'Cancel from your device’s subscription settings.',
    restore: 'Restore purchase',
    restoring: 'Restoring…',
    restored: 'Purchase restored',
    nothingToRestore: 'No previous purchase to restore',
    nothingToRestoreTrial: (d) => `No previous purchase to restore. New here? Tap «Start ${d}-day free trial» above to open everything now. Cancel at least 24 hours before it ends and you pay nothing.`,
    failed: 'Something went wrong. Please try again',
    terms: 'Terms of Use',
    privacy: 'Privacy Policy',
    and: '·',
    plansLabel: 'Choose a plan',
    planMonthly: 'Monthly',
    planAnnual: 'Annual',
    planLifetime: 'Lifetime',
    perYear: 'year',
    save: (pct) => `Save ${pct}%`,
    monthlyEq: (price) => `${price}/mo`,
    lifetimeSub: 'Pay once, keep it',
    renewAnnual: 'Renews automatically after 1 year. Cancel anytime; access continues until the period ends.',
    lifetimeNote: 'One payment. No renewal and no further charges.',
    lifetimeManage: 'On another device, use Restore purchase.',
    trialTitle: 'Keep PRO after your trial',
    trialLede: 'Pick a plan to keep everything you have now.',
    ctaKeep: 'Keep PRO',
    ctaTrial: (d) => `Start ${d}-day free trial`,
    trialBadge: (d) => `${d}-day free trial`,
    trialTerms: (d, price, plan) => `Free for ${d} days, then ${price}/${plan === 'annual' ? 'year' : 'month'}. Cancel anytime.`,
    trialFine: (d, price, plan) => `You won’t be charged today. When your ${d}-day free trial ends, you’ll be charged ${price}, and it renews automatically every ${plan === 'annual' ? 'year' : 'month'}. Cancel at least 24 hours before the trial ends and you won’t be charged. Cancel from your device’s subscription settings.`,
    trialHeadTitle: (d) => `Try PRO free for ${d} days`,
    trialHeadLede: 'AI stock analysis opens at once, with no ads. Cancel at least 24 hours before the trial ends and you pay nothing.',
    trialAnnounceEyebrow: 'New · Free trial',
    trialVals: ['AI explains why a stock moved, and the risks', 'Full AI analysis and institutional holdings'],
    trialWatchlist: `Track up to ${MAX_ITEMS} stocks in one watchlist`,
    trialSteps: (d, price, plan, place) => [
      ['Today', 'Full PRO access, free'],
      ['Until 24h before end', `Cancel in ${place}, no charge`],
      [`In ${d} days`, plan === 'annual' ? `${price}/year, renews automatically every year` : `${price}/month, renews automatically`],
    ],
    cancelPlace: { ios: 'App Store subscriptions', android: 'Google Play subscriptions', other: 'your device’s subscription settings' },
  },
  ja: {
    close: '閉じる',
    eyebrow: 'SIGNUM PRO',
    title: '閉じていた分析がすぐ開きます',
    lede: '広告を見る必要も、広告もありません。',
    benefits: [
      'AI分析・クオンツシグナル・機関保有が開く',
      '投資家レンズは10位まで（無料は3位）',
      'バナー広告と全画面広告をすべて非表示',
    ],
    watchlist: `マイ銘柄${MAX_ITEMS}銘柄`,
    watchlistChips: `マイ銘柄${MAX_ITEMS}銘柄 · 1行にインサイトチップ2つ`,
    noAds: '広告なし',
    alerts: '自分で決めた価格レベルの通知 · 1銘柄5件',
    watchlistTitle: `PROなら${MAX_ITEMS}銘柄まで`,
    watchlistLede: `無料は${FREE_LIMIT}銘柄まで`,
    alertsTitle: '決めた価格に届いたらプッシュで',
    alertsLede: '登録銘柄が自分で決めた価格（1銘柄5件）を上抜け・下抜けしたらお知らせします。最大100銘柄 · 広告もありません。',
    ctaPro: 'PROを始める',
    beforeTag: '現在',
    afterTag: 'PRO',
    adLabel: '広告',
    perMonth: '月',
    cta: 'PROですぐ開く',
    ctaBusy: '処理中…',
    unavailable: '現在購入できません',
    renewNote: '毎月自動更新されます。いつでも解約でき、期間終了までご利用いただけます。',
    manageNote: '解約は端末の定期購読設定から行えます。',
    restore: '購入を復元',
    restoring: '復元中…',
    restored: '復元しました',
    nothingToRestore: '復元できる購入がありません',
    nothingToRestoreTrial: (d) => `復元できる購入がありません。初めての方は上の「${d}日間無料で始める」ですぐに使えます。体験終了の24時間前までに解約すれば請求されません。`,
    failed: '失敗しました。しばらくしてからお試しください',
    terms: '利用規約',
    privacy: 'プライバシーポリシー',
    and: '・',
    plansLabel: 'プランを選択',
    planMonthly: '月額',
    planAnnual: '年額',
    planLifetime: '買い切り',
    perYear: '年',
    save: (pct) => `${pct}%お得`,
    monthlyEq: (price) => `月あたり${price}`,
    lifetimeSub: '一度の購入でずっと使える',
    renewAnnual: '1年後に自動更新されます。いつでも解約でき、期間終了までご利用いただけます。',
    lifetimeNote: '一度の購入でずっと使えます。自動更新・追加料金はありません。',
    lifetimeManage: '別の端末では「購入を復元」で戻せます。',
    trialTitle: '体験後もPROを使うには',
    trialLede: 'プランを選ぶと、今と同じように使い続けられます。',
    ctaKeep: 'PROを続ける',
    ctaTrial: (d) => `${d}日間無料で始める`,
    trialBadge: (d) => `${d}日間無料体験`,
    trialTerms: (d, price, plan) => `${d}日間無料、その後${plan === 'annual' ? '年額' : '月額'}${price}で自動更新・いつでも解約可`,
    trialFine: (d, price, plan) => `本日は請求されません。${d}日間の無料体験が終わると${price}が請求され、以後${plan === 'annual' ? '1年' : '1か月'}ごとに自動更新されます。体験終了の24時間前までに解約すれば請求されません。解約は端末の定期購読設定から行えます。`,
    trialHeadTitle: (d) => `PRO ${d}日間無料体験`,
    trialHeadLede: '広告なしでAIの銘柄分析がすぐ開きます。体験終了の24時間前までに解約すれば請求されません。',
    trialAnnounceEyebrow: '新しい無料体験',
    trialVals: ['株価が動いた理由とリスクをAIがすぐ解説', '銘柄別AI分析と機関保有の詳細まで'],
    trialWatchlist: `気になる株を最大${MAX_ITEMS}銘柄まとめてチェック`,
    trialSteps: (d, price, plan, place) => [
      ['今日', 'PROのすべてが無料で開く'],
      ['終了24時間前まで', `${place}で解約すれば請求なし`],
      [`${d}日後`, plan === 'annual' ? `年額${price}を請求・以後毎年自動更新` : `月額${price}を請求・以後自動更新`],
    ],
    cancelPlace: { ios: 'App Storeのサブスクリプション', android: 'Google Playの定期購入', other: '端末の定期購読設定' },
  },
};

/** 칩은 칩 차등(WATCHLIST_CHIP_TIERING)이 켜졌을 때만 PRO 혜택이다 — 꺼져 있으면(기본) «내 종목 100개 · 광고 없음»만 판다.
 *  모듈에서 한 번 고른다(렌더마다 새 객체를 만들지 않게). */
const SHOWN: typeof COPY = WATCHLIST_CHIP_TIERING
  ? (Object.fromEntries(Object.entries(COPY).map(([k, v]) => [k, { ...v, watchlist: v.watchlistChips, trialWatchlist: v.watchlistChips }])) as typeof COPY)
  : COPY;

/** 자동 갱신·해지 안내 한 단락 — 일본어는 문장 사이에 띄어쓰기를 두지 않는다(«…いただけます。 解約は…»가 되지 않게) */
const fineLine = (loc: PaywallLocale, t: { renewNote: string; manageNote: string }) => `${t.renewNote}${loc === 'ja' ? '' : ' '}${t.manageNote}`;


/** 결제 전 화면에 반드시 같이 보여야 하는 문구(자동 갱신·해지·복원·약관) — «내 종목» 시트도 같은 문구를 쓴다 */
export function paywallLegalCopy(locale: string) {
  const loc: PaywallLocale = locale === 'ko' ? 'ko' : locale === 'ja' ? 'ja' : 'en';
  const t = COPY[loc];
  return {
    renewNote: t.renewNote, manageNote: t.manageNote, fine: fineLine(loc, t),
    restore: t.restore, restoring: t.restoring, restored: t.restored, nothingToRestore: t.nothingToRestore,
    failed: t.failed, terms: t.terms, privacy: t.privacy, and: t.and, unavailable: t.unavailable, perMonth: t.perMonth,
  };
}

/** 월간 무료 체험을 받을 수 있는 사람에게 보일 단추·고지 — 페이월과 같은 문구. «내 종목» 시트가 쓴다 */
export function paywallTrialCopy(locale: string, days: number, price: string) {
  const loc: PaywallLocale = locale === 'ko' ? 'ko' : locale === 'ja' ? 'ja' : 'en';
  return { cta: COPY[loc].ctaTrial(days), trust: TRUST_LINE[loc], fine: COPY[loc].trialFine(days, price, 'monthly') };
}

/**
 * 링크 줄(구매 복원 · 이용약관 · 개인정보처리방침)이 두 줄로 접히면 줄 끝·줄 머리에 걸린 구분점을 숨긴다 — en·ja 에서 «·»가
 * 줄 끝에 매달렸다(9/29 최종 점검②). 구분점(data-sep)은 양옆 링크가 같은 줄일 때만 보인다. 링크 자체는 nowrap(CSS)이라
 * 접힘은 링크 사이에서만 난다. 폭이 바뀌면(회전·글자 확대·글꼴 도착 — 줄 높이가 바뀐다) 다시 잰다. «내 종목» 시트도 쓴다.
 */
export function useLineEdgeDots(ref: RefObject<HTMLElement | null>, visible = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !visible) return;
    const run = () => {
      const kids = Array.from(el.children) as HTMLElement[];
      kids.forEach((k, i) => {
        if (k.dataset.sep == null) return;
        const a = kids[i - 1], b = kids[i + 1];
        const sameLine = !!a && !!b && Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 2;
        k.style.visibility = sameLine ? '' : 'hidden';
      });
    };
    run();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(run);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, visible]);
}

/** ★11/26 블프 카드용 — iOS 앱인가 · 프리뷰 확인 모드(?sgbfpw=1 — 로컬·*.vercel.app 만, 운영 도메인에선 previewFlag 가 항상 false — 스위치도 켜짐으로 본다) */
function bfPwHere(): { ios: boolean; preview: boolean } {
  try {
    const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
    if (cap?.isNativePlatform?.()) return { ios: cap.getPlatform?.() === 'ios', preview: false };
  } catch { /* 웹 */ }
  try { const p = previewFlag('sgbfpw'); return { ios: p, preview: p }; } catch { return { ios: false, preview: false }; }
}

/** ★11/11 체험 만료 뒤 1회 페이월 — 머리·버튼 문구와 «체험 동안 / 무료에서 달라지는 것» 묶음(lib/app/trialExpired). 가격·고지·복원은 그대로 */
export type PaywallContext = { weekPeriod?: string; priceAnswer?: PreparedPriceOffer; title: string; lede: string; cta: string; sections: { label: string; items: string[] }[] };

export function ProPaywall({ gateAsk = false, onGateShown, onS1Shown, gateExit, dashboardAsk = false, locale, onClose, hardGate = false, dismissAsk, onAskAction, gateValue, oneStockTicker, gateVisible = true, adPass, previewPrice, previewPlans, lead = 'ads', alerts = process.env.NEXT_PUBLIC_WATCHLIST_ALERTS === '1', onNavigate, returnFocus, src, day0Route, reverseMoment, keepOpenWhilePro = false, context, subscriptionOnly = false, onProConfirmed, discountOffer, trialHead = false, annualTrialDefault = false, trialAnnounce = false, offers: offersProp }: {
  /** 기존 사용자 관문만 — 맨 아래에 «왜 아직인지» 한 번 묻는다(스위치 gate-ask:on) */
  gateAsk?: boolean;
  gateExit?: ReturnType<typeof useGateExitOffer>;
  dashboardAsk?: boolean;
  locale: string;
  /** 퍼널 측정 — 이 페이월을 연 화면. 없으면 lead 로 짐작한다(«내 종목» 호스트 = wl_paywall · 프리뷰 가격 = preview) */
  src?: FunnelSrc;
  day0Route?: Day0Route;
  reverseMoment?: import('@/lib/app/reverse24').ReverseMoment;
  onClose: () => void;
  hardGate?: boolean;
  dismissAsk?: () => void;
  onGateShown?: () => void;
  onS1Shown?: () => void;
  onAskAction?: (action: AskAction) => void;
  gateValue?: GateValue | null;
  oneStockTicker?: string | null;
  gateVisible?: boolean;
  adPass?: ReturnType<typeof useHardGateReward>;
  /** 닫힐 때 초점을 돌려줄 요소 — 주면 마운트 때의 activeElement 대신 이것을 쓴다. 동적 로드로 늦게 마운트되면 그 사이
      아래 층(시트)이 inert 가 되며 초점이 body 로 빠져, 닫은 뒤 초점이 갈 곳을 잃었다(E6 — «내 종목» 호스트가 먼저 잡아 넘긴다) */
  returnFocus?: HTMLElement | null;
  /** 약관·개인정보로 옮겨 갈 때 — 주면 이동을 여기에 맡긴다(«내 종목» 호스트: 페이월·시트를 닫고 얹은 히스토리 칸을 걷은 뒤 이동).
      없으면 예전처럼 바로 router.push */
  onNavigate?: (path: 'terms' | 'privacy') => void;
  /** 디자인 확인용에만 쓴다. 실제 화면에서는 절대 넘기지 않는다 —
      가격은 스토어가 준 값이어야 한다. */
  previewPrice?: string;
  /** 디자인 확인·심사 스크린샷 전용(paywall-preview) — 여러 플랜 카드 모양. 실제 화면에서는 절대 넘기지 않는다 */
  previewPlans?: PaywallPlan[];
  /** 어디서 열렸나 — 첫 줄(굵게)에 올릴 혜택. 기본은 광고 제거(설정·가치 벽) */
  lead?: 'ads' | 'watchlist' | 'alerts';
  /** «내 종목» 알림 혜택 줄을 보일지(NEXT_PUBLIC_WATCHLIST_ALERTS) — 없는 기능을 팔지 않는다 */
  alerts?: boolean;
  /** ★11/11 체험 종료 안내 전용 — 체험 중(이미 PRO)이어도 열린 채 둔다. 구매가 끝나면(PRO 확인) 닫는다. 다른 호출부는 넘기지 않는다(예전처럼 PRO 면 즉시 닫힘) */
  keepOpenWhilePro?: boolean;
  /** ★11/11 체험 만료 뒤 1회 페이월(TrialSavePaywall 만 넘긴다) — 혜택 목록 자리에 실제 값 묶음, 머리·버튼 문구만 바뀐다. 다른 호출부는 넘기지 않는다 */
  context?: PaywallContext;
  /** ★11/11 «내 종목» 알림 벨 경로 전용 — 구독(월·연)만 카드로 그린다(평생 빼기). 다른 호출부는 넘기지 않는다 */
  subscriptionOnly?: boolean;
  /** ★11/11 «내 종목» 알림 벨 경로 전용 — PRO 가 확인되면(구매·복원·쿠폰·다른 경로) «닫기 대신» 부른다. 닫기와 다음 화면은 호출부 몫.
      머리 문구는 바꾸지 않는다(keepOpenWhilePro 와 무관 — 그건 체험 종료 안내 전용). 다른 호출부는 넘기지 않는다(예전처럼 PRO 면 닫힘) */
  onProConfirmed?: () => void;
  /** ★11/12 체험 만료자 «월간 첫 달 할인» 카드 — 만료 1회 페이월(TrialSavePaywall · src trial_expired · context)만 넘긴다.
      스토어 오퍼(ExpiredOffer — 대상 판정·서명·옵션 확인을 마친 것)일 때만 결제가 된다. 값만 있는 것(ExpiredOfferView)은 개발 미리보기 전용.
      다른 호출부는 넘기지 않는다 → 카드·할인 결제 경로 자체가 없다(예전 화면 그대로) */
  discountOffer?: ExpiredOffer | ExpiredOfferView | null;
  /** ★11/16 첫 실행 페이월 전용 — 고른 플랜에 무료 체험이 적용되면 머리를 «PRO 7일 무료»로. 체험이 없으면 예전 머리 */
  trialHead?: boolean;
  /** 체험 진입점에서 열기 전에 확인한 스위치. 모름은 월간 기본. */
  annualTrialDefault?: boolean;
  /** ★11/16 밤 기존 무료 사용자 1회 안내(TrialAnnounceGate) — trialHead 와 함께. 체험이 적용될 때만 눈썹 자리에 «새로 생긴 무료 체험» */
  trialAnnounce?: boolean;
  /** ★11/16 첫 실행 페이월 전용 — 판정에 쓴 스토어 오퍼(체험 일수 포함)를 그대로 그린다(재조회 실패로 체험 없는 화면이 되지 않게, 관문 11161250 ②).
      비면 훅 값. 다른 호출부는 넘기지 않는다 */
  offers?: PlanOffer[];
}) {
  const [waitingForC, setWaitingForC] = useState(() => !dashboardAsk && currentOneStock()?.ask === 'c');
  useLayoutEffect(() => {
    const release = src !== 'reoffer' ? holdReoffer() : undefined;
    if (dashboardAsk) return release;
    const finish = beginPaymentSheetRequest();
    const session = currentOneStock();
    if (session?.ask === 'c') session.dismissAsk();
    setWaitingForC(false);
    return () => { finish(); release?.(); };
  }, [dashboardAsk, src]);
  const router = useRouter();
  const loc: PaywallLocale = locale === 'ko' ? 'ko' : locale === 'ja' ? 'ja' : 'en';
  const t = SHOWN[loc];

  const { isPro, ready, offers: hookOffers, purchase, purchaseOffer, purchasePending, storeFlowActive, restore, refreshOffers } = useProStatus(loc, offersProp, !!onS1Shown || src === 'day0' || src === 'reoffer' || src === 'reverse24');
  const priceAnswer = context?.priceAnswer;
  const available = offersProp && offersProp.length ? offersProp : hookOffers;
  // 관문 할인은 정가 월간 카드가 «지금» 있을 때만 그린다 — 연 뒤 상품 목록이 바뀌어 월간이 사라지면 할인도 내린다.
  const exitOffer = gateExit?.offer && available.some(p => p.plan === 'monthly') ? gateExit.offer : null;

  // 목표 할인과 함께 읽은 실제 월간 패키지는 훅의 별도 오퍼링 요청이 늦어도 표시할 수 있다.
  // 관문 할인은 정가 월간 카드가 원래 있을 때만 연다(tryOpen 의 canShow) — 관문 상품 목록에 월간을 덧붙이지 않는다.
  const confirmedMonthly = priceAnswer?.offer ?? (context?.weekPeriod && discountOffer?.kind === 'codeuser_week' && 'pkg' in discountOffer ? discountOffer : undefined);
  const offers: PlanOffer[] = confirmedMonthly && !available.some(p => p.plan === 'monthly')
    ? [...available, { plan: 'monthly', pkg: confirmedMonthly.pkg, priceString: confirmedMonthly.regularPriceString,
        price: confirmedMonthly.pkg.product.price, currencyCode: confirmedMonthly.pkg.product.currencyCode }]
    : available;
  const hasRegularMonthly = useRef(false);
  hasRegularMonthly.current = offers.some(p => p.plan === 'monthly');
  // 안드로이드: 스토어가 무료 체험을 주는 사람에게는 «오늘 결제» 할인을 띄우지 않는다 — 할인이 기본 선택이 되면 체험 버튼이 사라진다.
  //   체험을 이미 쓴 사람은 스토어가 체험을 주지 않으므로 지금처럼 할인을 본다.
  const canOfferExit = useRef<() => boolean>(() => false);
  canOfferExit.current = () => hasRegularMonthly.current && !(shellPlatform() === 'android' && offers.some(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0));
  // 일반 할인 입력은 만료 페이월(context)에서만, 관문 입력은 Android 거절 시 자격을 확인한 뒤에만 그린다.
  //   정가 월간 카드(스토어 오퍼링)가 있을 때만 — 할인 결제가 안 되면 같은 화면에서 정가를 고를 수 있어야 한다(관문 11121047)
  const offer = exitOffer ?? (context && discountOffer && (previewPlans ?? offers).some((p) => p.plan === 'monthly') ? discountOffer : null);
  const offerReal = offer && 'platform' in offer ? (offer as ExpiredOffer) : null;
  const week = offerReal?.kind === 'codeuser_week' ? codeuserWeekCopy(loc) : null;
  const preparedOffer = exitOffer ? { offer: exitOffer } : week && offerReal ? { offer: offerReal, key: context?.weekPeriod } : priceAnswer;
  const offerSrc = exitOffer ? 'gate_exit_offer' : week ? 'codeuser_week' : 'trial_expired_offer';
  const oc = expiredOfferCopy(loc);
  // 퍼널: 연 화면 — 열릴 때 한 번 «open», 구매 버튼에 «cta», 결과는 useProStatus 가 이 출처로 센다
  const funnelSrc: FunnelSrc = src ?? (previewPrice ? 'preview' : lead === 'ads' ? 'other' : 'wl_paywall');
  const acted = useRef(false);
  const firstAction = useCallback((action: FirstAction) => {
    if (acted.current) return;
    acted.current = true;
    void funnel().then(m => m.trackFunnel('first_act', { src: funnelSrc, action })).catch(() => {});
  }, [funnelSrc]);
  // 한 시트가 열린 동안 스토어 복귀·오퍼 재조회로 실험군을 바꾸지 않는다.
  const [initialCard] = useState(gateValue);
  // A·B 시트는 먼저 열릴 수 있다. 부모가 받은 최신 응답을 같은 시트에 표시한다.
  const value = onAskAction ? gateValue : initialCard;
  // ★12/10 만료가 지난 카드(장후 발표 카드를 받은 뒤 고정 시각이 지난 복귀 등)는 그리지 않는다.
  //   판정 시각은 화면이 열린 순간 하나로 고정 — 같은 방문의 열림·버튼이 같은 변형으로 집계되게(검토 12100849 ②)
  const [openedAt] = useState(() => Date.now());
  // ★1/1 광고로 하루를 쓴 적이 있고 7일 체험을 받을 수 있는 사람 — 종목 카드 대신 «체험하면 광고 없이 7일». 열린 순간 한 번만 정한다.
  const [adBack] = useState<GateValue | null>(() => (funnelSrc === 'hard_gate' || funnelSrc === 'hard_gate_all') && !onS1Shown
    && !!offersProp?.some(o => o.trialDays === 7 && !!o.priceString?.trim()) && adPassUsedBefore()
    ? { locale: loc, ticker: '', why: GATE_AD_BACK[loc][0], kind: 'adback' } : null);
  const card = adBack?.locale === loc ? adBack : (onAskAction || isGateValueSurface(funnelSrc)) && value?.locale === loc && !(value.expiresAt != null && value.expiresAt <= openedAt) ? value : null;
  const variant: GateVariant | undefined = isGateValueSurface(funnelSrc) ? (card ? (card.kind ?? 'value') : 'base') : undefined;
  // ★12/14 iOS 만 — 안드는 결제 수단 예고 실험(12/17 판독) 중이고, 영어+Play 안내에서 주 버튼이 375×667 첫 화면 밖으로 밀린다(fix2 계산 −31px).
  const [receiptIos] = useState(() => shellPlatform() === 'ios');
  const receipt = receiptIos && variant && card?.receipt ? gateReceiptCopy(card.receipt, loc) : null;
  const scheduledRun = !onS1Shown && funnelSrc === 'hard_gate' ? hardGateRuns.current : null;
  const opened = useRef<{ run: typeof scheduledRun; detail: GateDetail } | null>(null);
  // ★12/18 붙어 있는 결제 화면 수 — 안드 신규 관문이 다른 결제 화면 위에 겹쳐 열리지 않게(paywallPresence).
  useLayoutEffect(() => paywallMounted(), []);
  useLayoutEffect(() => {
    const waitForVisible = !!onS1Shown || !!variant || funnelSrc === 'hard_gate_onestock';
    const record = () => {
      if (waitingForC || !gateVisible || (waitForVisible && document.visibilityState === 'hidden')) return;
      if (opened.current) {
        if (scheduledRun && opened.current.run !== scheduledRun) retainedGateRuns.add(scheduledRun);
        return;
      }
      // 출처와 관계없이 실제 표시된 결제 화면만 기기에서 한 번 기록한다.
      try { notePaywallOpened(window.localStorage); } catch { /* 저장소 막힘 */ }
      onS1Shown?.();
      onAskAction?.('show');
      const sampleShown = funnelSrc === 'hard_gate_onestock' && currentOneStock()?.claimGateView();
      const run = hardGateRuns.current;
      const surface = variant ? { locale: loc, variant } : {};
      const detail = reverseMoment ? { ...surface, reverseMoment } : day0Route ? { ...surface, day0Route } : surface;
      const shownDetail = receipt ? { ...surface, rcpt: 1 as const } : surface;
      opened.current = { run, detail: shownDetail };
      if (run && (funnelSrc === 'hard_gate' || funnelSrc === 'hard_gate_onestock')) {
        // S1이 뒤이은 두 번째 종목 관문의 열림을 소비하지 않게 회차 기록을 나눈다.
        const openedRuns = onS1Shown ? openedS1Runs : openedHardGateRuns;
        if (openedRuns.has(run)) {
          if (scheduledRun) {
            opened.current.detail = gateRunDetails.get(run) ?? {};
            retainedGateRuns.add(scheduledRun);
          }
          if (sampleShown) void funnel().then(m => m.trackFunnel('onestock_gate', { src: funnelSrc })).catch(() => {});
          return;
        }
        openedRuns.add(run);
        if (scheduledRun) gateRunDetails.set(run, shownDetail);
      }
      // 열린 순간의 플랫폼·표시를 잡아 둔다 — 비동기 전송 중 브리지가 끊겨도 누락하지 않게(관문 12100706 ②)
      const shellAtOpen = shellPlatform();
      const offerAtOpen = hardGate && funnelSrc === 'hard_gate' ? gateOffer.current : null;
      const iosTrialAtOpen = hardGate && shellAtOpen !== 'android' ? (iosTrialShown.current ? 'hg_ios_trial' : 'hg_ios_plain') : null;
      // 표시 커밋에서 관찰을 닫는다. 동적 모듈을 기다리는 동안의 pause도 이미 열린 회차다.
      if (scheduledRun) {
        reportGateOpen(scheduledRun, detail);
      }
      if (scheduledRun || funnelSrc === 'hard_gate_all') onGateShown?.();
      void funnel().then(m => {
        if (!scheduledRun) m.trackFunnel('open', { src: funnelSrc, ...detail });
        if (sampleShown) m.trackFunnel('onestock_gate', { src: funnelSrc });
        if (card && !onAskAction) m.trackFunnel('gate_value_shown', { src: funnelSrc, ...shownDetail });
        if (offerAtOpen) m.trackFunnel('hg_offer_at_open', { src: funnelSrc, ...surface, gateOffer: offerAtOpen });
        // ★12/10 iOS 관문 — 열린 순간 무료 체험이 실제로 보였나(계측만 · 회차 중복 검사 뒤 · open 과 같은 비콘 플랫폼). 맨 끝에 둔다.
        // 열린 순간 셸이 iOS 이거나, 브리지가 잠시 끊겨(web) 비콘이 iOS 로 붙일 때만 — open 과 같은 플랫폼
        if (iosTrialAtOpen && (shellAtOpen === 'ios' || m.beaconPlatform?.() === 'ios')) m.trackFunnel(iosTrialAtOpen, { src: funnelSrc });
      }).catch(() => {});
    };
    record();
    if (waitForVisible && gateVisible && !opened.current) {
      document.addEventListener('visibilitychange', record);
      return () => document.removeEventListener('visibilitychange', record);
    }
  }, [waitingForC, gateVisible, funnelSrc, variant, card, receipt, loc, scheduledRun, onAskAction, onGateShown, onS1Shown, hardGate, day0Route, reverseMoment]);

  const askCardShown = useRef(false);
  useLayoutEffect(() => {
    if (!onAskAction || !gateVisible || !card || askCardShown.current) return;
    const record = () => {
      if (document.visibilityState === 'hidden' || askCardShown.current) return;
      askCardShown.current = true;
      void funnel().then(m => m.trackFunnel('gate_value_shown', { src: funnelSrc, locale: loc, variant: card.kind ?? 'value' })).catch(() => {});
    };
    record();
    if (!askCardShown.current) {
      document.addEventListener('visibilitychange', record);
      return () => document.removeEventListener('visibilitychange', record);
    }
  }, [onAskAction, gateVisible, card, funnelSrc, loc]);
  useEffect(() => {
    void funnel().then((m) => m.noteFunnelSrc(funnelSrc)).catch(() => {});
    const run = hardGate && funnelSrc === 'hard_gate' ? activeHardGateRun() : null;
    if (run && !judgedHardGateRuns.has(run)) judgedHardGateRuns.add(run);
    else return;
    void funnel().then(m => {
      m.trackFunnel('fr_judge', { src: hardGateRunSrc(run.count) });
      if (run.due === 'age') m.trackFunnel('fr_judge', { src: 'hg_age72' });
    }).catch(() => {});
    // 열릴 때 한 번만(출처는 열린 동안 바뀌지 않는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 할인 카드가 «보였다» — 스토어 오퍼일 때 한 번(정가 오퍼링이 늦게 와 카드가 나중에 생겨도 센다)
  const offerSeen = useRef(false);
  const priceCard = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!offerReal || offerSeen.current) return;
    const mark = () => {
      if (offerSeen.current || (priceAnswer && document.visibilityState !== 'visible')) return;
      if (priceAnswer && !claimPriceOffer(priceAnswer.key)) { onClose(); return; }
      offerSeen.current = true;
      void funnel().then(m => {
        m.trackFunnel('open', { src: offerSrc });
        if (priceAnswer || exitOffer || offerSrc === 'codeuser_week') m.trackFunnel('price_offer_shown', { src: offerSrc });
      }).catch(() => {});
    };
    if (!priceAnswer && !exitOffer && offerSrc !== 'codeuser_week') { mark(); return; }
    const card = priceCard.current;
    if (!card) return;
    // 사유 응답자의 첫 복귀에는 선택된 기존 카드를 스크롤 영역 안에 둔다.
    const present = () => {
      if (document.visibilityState !== 'visible') return;
      card.scrollIntoView?.({ block: 'nearest' });
      mark();
    };
    present();
    document.addEventListener('visibilitychange', present);
    return () => document.removeEventListener('visibilitychange', present);
  }, [offerReal, priceAnswer, exitOffer, offerSrc, onClose]);
  const priceBuying = useRef(false);
  const iosTrialShown = useRef(false);
  const gateOffer = useRef<GateOffer | null>(null);
  const [regularBusy, setBusy] = useState(false);
  const busy = regularBusy || storeFlowActive;
  const [prepaid, setPrepaid] = useState(false);
  const prepaidShown = useRef(false);
  const prepaidEligible = !isPro && gateVisible && !adPass?.busy && !previewPrice && !previewPlans;
  useLayoutEffect(() => {
    if (!prepaidEligible) setPrepaid(false);
  }, [prepaidEligible]);
  const [note, setNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<PlanId | null>(null);
  // ★11/12 구매 전 읽기 사이에 닫혔나(닫기 버튼 · 언마운트) — 닫힌 페이월 뒤에 구매 창을 열지 않는다
  const alive = useRef(true);
  const closedByUser = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const showPrepaid = useCallback(() => {
    if (!prepaidShown.current && alive.current && !closedByUser.current && shellPlatform() === 'android') setPrepaid(true);
  }, []);
  const closeNormally = useCallback(() => {
    if (dismissAsk && (busy || purchasePending)) return;
    firstAction('close');
    if (funnelSrc === 'day0' && !closedByUser.current) void funnel().then(m => m.trackFunnel('close', { src: 'day0' })).catch(() => {});
    closedByUser.current = true;
    if (dismissAsk) { onAskAction?.('close'); dismissAsk(); }
    else onClose();
  }, [onClose, dismissAsk, busy, purchasePending, onAskAction, firstAction, funnelSrc]);
  // 만료 할인은 기본 선택한다. 관문 할인은 아래에서 현재 스토어 플랜을 확인한다.
  const [offerOn, setOfferOn] = useState(true);
  const presentedExit = useRef<unknown>(null);
  const offerSelected = !!offer && offerOn;
  const offerOnNow = useRef(offerOn); // 결제 직전 «지금도 할인 카드를 고른 상태인가» (관문 12100231 ①)
  offerOnNow.current = offerOn;
  const closeByUser = useCallback(() => {
    if (hardGate && gateExit) {
      if (exitOffer) { if (busy || purchasePending) return; gateExit.dismiss(); presentedExit.current = null; setNote(null); return; }
      // 할인이 준비되지 않았거나 다른 흐름이 진행 중이면 main 과 같은 닫기(닫을 수 있는 관문만) — 기다리지 않는다.
      const fallback = () => { if (dismissAsk && alive.current) closeNormally(); };
      if (busy || purchasePending || adPass?.busy) { fallback(); return; }
      gateExit.tryOpen(fallback, () => canOfferExit.current());
    } else if (!hardGate || dismissAsk) closeNormally();
  }, [hardGate, gateExit, exitOffer, busy, purchasePending, adPass, dismissAsk, closeNormally]);

  // 스토어가 준 월간 오퍼. 없으면 «가격을 지어내지 않고» 버튼을 잠근다.
  const monthly = offers.find((o) => o.plan === 'monthly') ?? null;

  // ★11/9 여러 플랜(월간·연간·평생) — 스토어가 연간·평생 패키지를 «실제로» 내려줬을 때만(그리고 노출 스위치가 켜졌을 때만 —
  //   config/iap.ts). 월간만 있으면 multi=false → 화면은 예전과 바이트 단위로 같다(가격 한 줄 + 버튼).
  //   ★11/11 수리(코덱스 야간 11/10): 예전 multi 는 «월간이 있을 때만» 참이라, 스토어가 연간·평생만 주면 multi=false →
  //   selectedOffer=monthly=null → 버튼이 잠겨 아무것도 살 수 없었다. 이제 월간이 아닌 플랜이 하나라도 오면 카드로 그리고 그 플랜을 산다.
  const plans: PaywallPlan[] = (previewPlans ?? offers).filter((p) => !subscriptionOnly || p.plan !== 'lifetime');
  iosTrialShown.current = plans.some((p) => (p.trialDays ?? 0) > 0);
  // 기존 관문은 확인된 7일 상품이 있을 때만 기본 선택 후보를 좁힌다. 표시·직접 선택은 전체 상품을 유지한다.
  const weekTrials = src === 'reoffer' || src === 'hard_gate_all' || src === 'hard_gate' ? plans.filter(p => p.trialDays === 7 && p.priceString) : [];
  const defaults = src === 'reoffer' || weekTrials.length > 0 ? weekTrials : plans;
  const defaultTrial = trialHead && !context && !keepOpenWhilePro ? trialDefaultPlan(defaults, annualTrialDefault) : null;
  // day0·코드 대안은 연간 기본이 꺼져 있어도 체험 없는 월간을 먼저 고르지 않는다(first_run 은 main 그대로 — 관문 12140957 #1).
  const preferTrial = src === 'reverse24' || src === 'day0' || src === 'code_miss';
  const trialFirst = preferTrial && !plans.some(p => p.plan === defaultTrial && (p.trialDays ?? 0) > 0 && p.priceString)
    ? plans.find(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0 && p.priceString)?.plan ?? null : defaultTrial;
  // ★12/30 설정·내 종목 등 체험 머리가 없는 화면도 기본 선택은 체험되는 월간 — 12/4 에 체험 화면만 월간으로 바꾸고 이쪽은 연간이 남아 있었다.
  //   선택만 바꾼다(카드 순서·문구 그대로). 월간에 확인된 체험·가격이 없으면 예전 규칙.
  // ★1/1 기존 관문에서 체험이 없는 사람(무료 코드·체험을 이미 쓴 사람)도 월간부터 — 지금까지의 실제 결제는 월간이고, 연간 일시불이 먼저 보이고 있었다.
  const spentTrial = funnelSrc === 'hard_gate_all' && plans.length > 0 && !plans.some(p => (p.trialDays ?? 0) > 0);
  const openDefault = trialFirst ?? (spentTrial && plans.some(p => p.plan === 'monthly' && p.priceString) ? 'monthly' : null) ?? (!trialHead && !context && !keepOpenWhilePro && !hardGate &&
    plans.some(p => p.plan === 'monthly' && (p.trialDays ?? 0) > 0 && p.priceString) ? 'monthly' : null);
  const { multi, selected: pickedPlan } = paywallSelection(plans, picked ?? openDefault);
  // 기본 선택 = 연간(있으면) — 없으면 월간 — 둘 다 없으면 첫 플랜(평생)
  const selected: PlanId = pickedPlan;
  const selectedOffer = multi ? (offers.find((o) => o.plan === selected) ?? null) : monthly;
  const savePct = multi ? annualSavePct(plans.find((p) => p.plan === 'monthly'), plans.find((p) => p.plan === 'annual')) : null;
  const hasWeekTrial = selectedOffer?.plan !== 'lifetime' && selectedOffer?.trialDays === 7 && !!selectedOffer.priceString?.trim();
  // 새 관문 할인이 처음 열릴 때만 기본 선택·노출 기록을 초기화한다. 약관 화면을 다녀와 같은 할인이 다시 보이면
  //   사용자가 고른 플랜(연간 체험 등)과 노출 기록을 그대로 둔다(관문 12100137 ①④).
  useLayoutEffect(() => {
    if (exitOffer && exitOffer !== presentedExit.current) {
      presentedExit.current = exitOffer;
      offerSeen.current = false;
      setOfferOn(!hasWeekTrial);
    }
  }, [exitOffer, hasWeekTrial]);
  // ★1/1 iOS 기존 관문 — 체험을 이미 쓴 사람은 거절(결제창 취소)을 기다리지 않고 준비된 첫 달 할인을 바로 보인다.
  //   자격·하루 1회·최대 3일은 gateExit 가 그대로 정한다. 이미 무언가를 누른 뒤라면 카드를 끼워 넣지 않는다.
  const exitTried = useRef(false);
  useEffect(() => {
    if (!spentTrial || !gateExit?.prepared || exitTried.current || !gateVisible || acted.current || busy || purchasePending || adPass?.busy
      || shellPlatform() !== 'ios' || document.visibilityState !== 'visible') return;
    exitTried.current = true;
    gateExit.tryOpen(undefined, () => canOfferExit.current());
  }, [spentTrial, gateExit, gateVisible, busy, purchasePending, adPass?.busy]);
  // ★11/16 무료 체험 — 고른 플랜(또는 한 줄 화면의 월간)에 스토어가 «자격 확인된» 체험을 줄 때만. 할인 카드를 고르면 없음
  const trialPlan: PaywallPlan | null = offerSelected ? null : multi ? (plans.find((p) => p.plan === selected) ?? null) : (monthly ?? null);
  const trialDays0 = trialPlan && trialPlan.plan !== 'lifetime' && trialPlan.trialDays ? trialPlan.trialDays : null;

  // ★11/26 블프 연간 첫 1년 50% 카드(lib/app/bfPaywall) — 체험이 적용되지 않는 정가 페이월에서만, 맨 위 한 장 + 기본 선택.
  //   스위치는 앱 시작 때 미리 읽어 둔다(BlackFridayHost). 아직이면 열린 뒤 BF_PW_LATE_MS 안에 확인될 때만 끼운다(늦게 밀려 잘못 누르지 않게)
  const [bfSw, setBfSw] = useState<boolean>(() => bfPwCachedOn());
  const [bfHere] = useState(() => bfPwHere());
  const bfIos = bfHere.ios;
  useEffect(() => {
    if (bfSw || !bfIos || bfHere.preview) return;
    const t0 = Date.now();
    let live = true;
    void bfPwSwitch().then((on) => { if (live && on && Date.now() - t0 <= BF_PW_LATE_MS) setBfSw(true); }).catch(() => {});
    return () => { live = false; };
    // 열릴 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const bfCard = bfPaywallCard({
    ios: bfIos, now: Date.now(), switchOn: bfSw || bfHere.preview, src: funnelSrc, context: !!context, discount: !!offer, trialHead,
    plans, locale: loc,
  });
  const bfc = bfPwCopy(loc);
  // 기본 선택 = 블프 카드(체험이 적용되면 체험 플랜) · 다른 카드를 누르면 그 카드(예전 구매) · 블프 카드를 다시 누르면 블프
  const [bfPick, setBfPick] = useState<boolean | null>(null);
  const bfSelected = !!bfCard && !offerSelected && bfDefaultSelected(bfPick, plans);
  const trialDays = bfSelected ? null : trialDays0;
  gateOffer.current = !bfSelected && trialPlan?.priceString && (trialPlan.plan === 'monthly' || trialPlan.plan === 'annual')
    ? { phase: onS1Shown ? 's1' : 'regular', plan: trialPlan.plan, trial: trialDays === 7 ? 'week' : (trialDays ?? 0) > 0 ? 'other' : 'none' }
    : null;
  const bfSeen = useRef(false);
  useEffect(() => {
    if (!bfCard || bfSeen.current) return;
    bfSeen.current = true;
    void funnel().then((m) => m.trackFunnel('open', { src: 'bf_pw' })).catch(() => {});
  }, [bfCard]);

  const trialScreen = !!trialDays && trialHead && !context && !keepOpenWhilePro;
  // 설정에서 연 코드 창이 PRO 없이 돌아와도 같은 안내 한 줄을 받는다(37일 «다른 시트·화면» 미노출 10회)
  const missScreen = trialScreen || (src === 'settings' && !!trialDays && !context && !keepOpenWhilePro);
  // iOS 전용 영수증이 두 줄로 접히면 작은 영어 관문에서 체험 버튼 하단이 잘린다.
  const receiptTrial = hardGate && receipt && loc === 'en' && trialScreen && plans.length > 1;
  // ★12/9 c29 — 이 화면에서 연 iOS 코드 창이 PRO 없이 돌아왔다(CodeMissTrialHost 가 자격·가격·PRO 를 방금 다시 확인) → 안에 기존 안내 한 줄
  //   받은 «플랜별 체험 일수»를 그대로 들고, 그릴 때마다 지금 고른 플랜의 일수가 화면 일수와 같을 때만 보인다(관문 12090713 ①)
  const [inlineTrials, setInlineTrials] = useState<CodeMissInlineDetail['trials'] | null>(null);
  // 구매 진행·승인 대기 중이거나 앱 공유 PRO 가 참이면 숨긴다(관문 12090755 ①②)
  const inlineMiss = !isPro && !busy && !purchasePending && !getProSnapshot().isPro && !!inlineTrials && !!trialDays && inlineTrials.find(x => x.plan === trialPlan?.plan && x.product === productIdOf(trialPlan))?.trialDays === trialDays;
  const noticeEligible = isPlayNoticeSource(funnelSrc) && gateVisible && !waitingForC && !inlineMiss &&
    !previewPrice && !previewPlans && trialDays === 7 && !!selectedOffer?.pkg?.product?.defaultOption?.freePhase &&
    shellPlatform() === 'android';
  const [assignment, setAssignment] = useState<{ src: FunnelSrc; arm?: PlayNoticeArm } | null>(null);
  const reminderSeen = useRef(false);
  const noticeSeen = useRef(false);
  // 구매 중에 늦은 응답이 도착하면 현재 탭의 군을 바꾸지 않는다.
  useEffect(() => {
    if (!noticeEligible) { setAssignment(null); return; }
    if (assignment?.src === funnelSrc || busy || purchasePending || storeFlowActive) return;
    let live = true;
    void readPlayNoticeArm().then(arm => {
      if (live) setAssignment({ src: funnelSrc, arm });
    });
    return () => { live = false; };
  }, [noticeEligible, funnelSrc, assignment, busy, purchasePending, storeFlowActive]);
  const noticeArm = noticeEligible && assignment?.src === funnelSrc ? assignment.arm : undefined;
  // 실험 노출 = 군이 정해진 뒤 시트가 보이는 순간 한 번(기존 open 과 같은 기준·양 군 동일). 관문 2회 보류 뒤 단순화(12102010):
  //   «버튼이 화면 안에 들어왔나»는 세지 않는다 — 기존 열림 합계와 같은 분모로 읽는다. 하드 게이트는 회차 객체당 한 번.
  const noticeArmRef = useRef<PlayNoticeArm | undefined>(undefined);
  noticeArmRef.current = noticeArm;
  const recordNotice = useCallback(() => {
    const arm = noticeArmRef.current;
    if (!arm || noticeSeen.current) return;
    if (document.visibilityState === 'hidden' || couponGuide.getSnapshot()) return;
    noticeSeen.current = true;
    const run = funnelSrc === 'hard_gate' || funnelSrc === 'hard_gate_onestock' ? hardGateRuns.current : null;
    if (run) { if (playNoticeSeenRuns.has(run)) return; playNoticeSeenRuns.add(run); }
    void funnel().then(m => m.trackFunnel('open', { src: funnelSrc, arm })).catch(() => {});
  }, [funnelSrc]);
  useLayoutEffect(() => {
    if (!noticeArm || noticeSeen.current) return;
    recordNotice();
    if (!noticeSeen.current) {
      const unsubscribe = couponGuide.subscribe(recordNotice);
      document.addEventListener('visibilitychange', recordNotice);
      return () => { unsubscribe(); document.removeEventListener('visibilitychange', recordNotice); };
    }
  }, [noticeArm, recordNotice]);
  const inlineMissRef = useRef(false);
  inlineMissRef.current = inlineMiss;
  const overlayRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    if (!hardGate || !gateExit || !overlay?.addEventListener) return;
    overlay.addEventListener('app:gate-back', closeByUser);
    return () => overlay.removeEventListener('app:gate-back', closeByUser);
  }, [hardGate, gateExit, closeByUser, waitingForC]);
  const codeOpenedAt = useRef(0);   // 이 화면에서 마지막으로 «코드 입력»을 누른 시각 — 그 전에 시작한 조회의 안내는 받지 않는다
  // 이 화면에서 «코드 입력»을 연 적이 있을 때만 받는다. 12/22: 두 번째 시도부터 막던 제한을 풀었다 — 번호가 여러 개인 코드 글에서 온 사람은
  //   여러 번 시도하는데 바로 그 사람들에게 안내가 빠졌다. 늦은 결과는 startedAt, 진행 중 시도는 redeemReturnActive,
  //   성공은 PRO 재확인·거두기 이벤트가 거른다.
  const codeOpens = useRef(0);
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const countedDefault = useRef(false);
  useEffect(() => {
    if (!trialScreen || picked || countedDefault.current) return;
    countedDefault.current = true;
    void funnel().then((m) => m.trackFunnel(selected === 'annual' ? 'trial_default_annual' : 'trial_default_monthly', { src: funnelSrc })).catch(() => {});
  }, [trialScreen, picked, selected, funnelSrc]);

  // 열었는데 가격이 없다 = 마운트 때 오퍼링을 못 받았다는 뜻. 여기서 한 번 더 받는다.
  useEffect(() => {
    if (!monthly && !previewPrice) void refreshOffers();
    // 페이월이 열릴 때 한 번만 — 가격이 들어오면 monthly 가 생겨 다시 돌지 않는다
  }, [monthly, previewPrice, refreshOffers]);
  const shownPrice = monthly?.priceString ?? previewPrice ?? null;

  // 이미 구독자면 페이월을 띄울 이유가 없다(복원 직후 포함).
  //   ★11/11 알림 벨 경로(onProConfirmed)는 닫기 대신 그 콜백 — 호출부가 닫고 그 종목 설정으로 넘긴다(쿠폰·다른 경로 포함)
  useEffect(() => {
    if (isPro && !keepOpenWhilePro && onProConfirmed) onProConfirmed();
    else if (isPro && !keepOpenWhilePro) onClose();
  }, [isPro, onClose, keepOpenWhilePro, onProConfirmed]);

  const ctaRef = useRef<HTMLButtonElement>(null);
  const onTop = useCallback(() => {
    const modals = document.querySelectorAll?.('[aria-modal="true"]');
    return !!overlayRef.current && (!modals?.length || modals[modals.length - 1] === overlayRef.current);
  }, []);
  // S1도 hard_gate를 쓰므로 정규 관문과 구분한다. 회차 판정은 AppFirstRunOnboarding에서만 한다.
  const regularIos = hardGate && funnelSrc === 'hard_gate' && !onS1Shown && !dismissAsk &&
    !previewPlans && !previewPrice && shellPlatform() === 'ios';
  const restoreFocus = useRestoreTrialFocus(regularIos,
    trialScreen && gateVisible && !waitingForC && !isPro && !purchasePending && !adPass?.busy && !exitOffer
      ? selectedOffer : null, busy, ctaRef, onTop);
  // 내 종목·설정 등은 trialHead 없이도 선택한 상품의 체험 일수를 버튼과 약관에 표시한다.
  const moreRetry = isMorePlayRetrySource(funnelSrc);
  const retry = usePlayRetry(funnelSrc, offers,
    gateVisible && !waitingForC && !isPro && !previewPlans && !previewPrice && !adPass?.busy &&
      (!moreRetry || (trialDays === 7 && !hardGate && !offer && !context && !keepOpenWhilePro)) &&
      (funnelSrc !== 'hard_gate_all' || (hardGate && trialScreen && !exitOffer && !onS1Shown)),
    busy || purchasePending, offerSelected ? exitOffer : null, selectedOffer, onTop);
  const retryAnnual = retry.annual;
  const adButtonRef = useRef<HTMLButtonElement>(null);
  const focusAdAfterRetry = useRef(false);
  useLayoutEffect(() => {
    // 질문 시트가 사라지고 결제 화면의 inert가 풀린 뒤에만 이동한다.
    if (retry.prompt || !focusAdAfterRetry.current) return;
    focusAdAfterRetry.current = false;
    const button = adButtonRef.current;
    if (!button || button.disabled || !gateVisible || !onTop()) return;
    button.scrollIntoView({ block: 'center' });
    button.focus({ preventScroll: true });
  }, [retry.prompt, gateVisible, onTop]);
  const closeRetry = () => {
    retry.dismiss();
    ctaRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!retry.prompt) return;
    const back = (e: Event) => { e.preventDefault(); closeRetry(); };
    document.addEventListener('app:prepaid-back', back);
    return () => document.removeEventListener('app:prepaid-back', back);
  }, [retry.prompt, closeRetry]);

  const subscribe = useCallback(async (selectedOffer: PlanOffer | null, offerSelected: boolean, attempt?: Awaited<ReturnType<typeof retry.take>>) => {
    if (busy || purchasePending) return;
    const retryReason = attempt?.reason;
    if (attempt && (!attempt.valid() || bfSelected)) return;
    if (attempt?.discount && (!exitOffer || !preparedOffer || !offerSelected)) { attempt.reject(); return; }
    firstAction('cta');
    const gateDetail = opened.current?.detail;
    if (bfSelected) {
      // ★11/26 블프 카드 — 코드가 채워진 애플 적용 창(블프 시트와 같은 경로 · lib/app/redeem). 구매 호출(RevenueCat purchase)은 쓰지 않는다.
      //   새로 PRO 가 되면 위 effect 가 닫는다. 체험 중(keepOpenWhilePro)이면 창을 연 뒤 닫는다(돌아와 열린 채 남지 않게)
      void funnel().then((m) => { m.trackFunnel('cta', { src: funnelSrc, ...gateDetail }); m.trackFunnel('cta', { src: 'bf_pw' }); }).catch(() => {});
      setBusy(true);
      setNote(null);
      const opened = await import('@/lib/app/redeem').then((m) => m.openBlackFridayRedeem('annual', 'bf_pw')).catch(() => false);
      if (alive.current) setBusy(false);
      if (!opened) { if (alive.current) setNote(t.failed); return; }
      if (keepOpenWhilePro && alive.current && !closedByUser.current) onClose();
      return;
    }
    if (offerSelected) {
      // 할인 결제 — 스토어 오퍼가 아니면(미리보기) 아무것도 하지 않는다. 실패해도 정가 결제로 넘기지 않는다
      if (!offerReal) return;
      if (preparedOffer && (!offerSeen.current || priceBuying.current)) return;
      if (preparedOffer) priceBuying.current = true;
      // 관문 할인은 할인 출처 한 줄로만 센다(관문 출처와 이중 집계 금지 · 관문 12100220 ③). 만료 할인은 기존대로 두 줄.
      if (exitOffer) onAskAction?.('cta');
      void funnel().then((m) => { if (!exitOffer) m.trackFunnel('cta', { src: funnelSrc, ...gateDetail }); m.trackFunnel('cta', { src: offerSrc }); }).catch(() => {});
      setBusy(true);
      setNote(null);
      // 관문 할인은 buyPriceOffer가 자격을 다시 확인하고 넘긴 실제 구매 옵션만 기록한다.
      let actualDiscount: string | null = null;
      let submitted = false;
      const buy: typeof purchaseOffer = async (fresh, source) => {
        if (attempt && !attempt.start(fresh)) return { ok: false, isPro: false, error: 'offer_unavailable' };
        submitted = true;
        actualDiscount = playDiscountId(fresh);
        return purchaseOffer(fresh, source);
      };
      const r = preparedOffer
        ? await import('@/services/priceOffer').then(m => m.buyPriceOffer(preparedOffer, offerSrc, exitOffer ? buy : purchaseOffer, () => alive.current && !closedByUser.current && (!attempt || attempt.valid()) && (offerSrc !== 'codeuser_week' || (offerOnNow.current && hasRegularMonthly.current)) && (!exitOffer || (gateExit?.stillShowing(exitOffer) === true && hasRegularMonthly.current && offerOnNow.current))))
        : await purchaseOffer(offerReal, 'trial_expired_offer');
      priceBuying.current = false;
      if (alive.current) setBusy(false);
      if (attempt && !submitted) { attempt.reject(); return; }
      if (retryReason) retry.result(retryReason, r);
      if (exitOffer && r.ok) onAskAction?.('buy');
      // 정가 결제와 같게 — 스토어 승인 뒤 권한 동기화가 늦어도 관문에 가두지 않는다(관문 12100220 ①).
      if (hardGate && r.ok && !r.isPro) { onClose(); return; }
      if (r.busy || (r.ok && r.isPro)) return; // 위 effect 가 닫는다
      if (r.cancelled && exitOffer && funnelSrc !== 'hard_gate_all' && !moreRetry && !retryReason && !closedByUser.current && retry.ask(actualDiscount)) return;
      if (r.cancelled) showPrepaid();
      if (!r.ok && !r.cancelled) { markSessionError(); setNote(t.failed); }
      return;
    }
    if (!selectedOffer || (attempt && !attempt.start())) return;
    onAskAction?.('cta');
    const purchaseTrial = retryReason === 'price' ? selectedOffer.trialDays : trialDays;
    const inlineAtTap = !!trialDays && inlineMissRef.current;   // 누른 순간 값 — 비동기 계측 전에 구매 진행으로 숨겨질 수 있다
    void funnel().then((m) => {
      m.trackFunnel('cta', { src: funnelSrc, ...(noticeArm && { arm: noticeArm }), ...gateDetail });
      if (hardGate && funnelSrc === 'hard_gate') {
        const event = hardGateOfferEvent(selectedOffer.plan, !!purchaseTrial, shellPlatform(), selectedOffer.pkg.product);
        if (event) m.trackFunnel(event.stage, { src: event.src });
      }
      if (trialScreen || retryReason === 'price') m.trackFunnel(selectedOffer.plan === 'annual' ? 'trial_cta_annual' : 'trial_cta_monthly', { src: funnelSrc });
      if (inlineAtTap) m.trackFunnel('fr_judge', { src: 'cm_inline_cta' });
    }).catch(() => {});
    setBusy(true);
    setNote(null);
    // ★11/12 신규 체험이면 «내 종목»으로 한 번(lib/app/trialStartWatchlist). 알림 벨 경로(onProConfirmed)는 그 종목 설정으로 가므로 제외.
    //   구매 전 읽기를 기다리는 사이 닫았으면 구매 창을 열지 않는다(관문 11112153 ②)
    const out = await purchaseWithTrialStart({
      read: attempt?.read,
      plan: onProConfirmed || keepOpenWhilePro ? 'none' : selectedOffer.plan,
      product: selectedOffer.pkg?.product?.identifier,
      // ★11/16 체험을 보여 준 화면이면 «그 화면에 그린 패키지»로 산다(그 사이 오퍼링이 바뀌어 다른 조건이 열리지 않게, 관문 11161253 ①)
      // ★12/8 체험 화면에서 체험 없는 플랜을 골라도 마찬가지 — 화면에 그린 가격의 패키지를 산다(관문 12080941: 표시 $50·요청 $90).
      //   purchasePro 가 «같은 플랜일 때만» 받으므로 항상 넘겨도 안전하다.
      purchase: () => purchase(selectedOffer.plan, funnelSrc, selectedOffer.pkg ?? undefined, noticeArm),
      stillOpen: () => alive.current && !closedByUser.current && (!attempt || attempt.valid()),
    });
    if (!out) { if (alive.current) setBusy(false); return; }
    const res = out.res;
    if (retryReason) retry.result(retryReason, res);
    if (res.ok) onAskAction?.('buy');
    if (hardGate && res.ok && !res.isPro) { onClose(); return; } // 스토어 승인 뒤 권한 동기화 중에는 다시 결제시키지 않는다.
    if (out.claimed) {
      if (alive.current) onClose();
      // 아래에 한도 시트가 있으면(내 종목 호스트 페이월) 그 시트의 «담으려던 종목 담기»가 끝난 뒤에 옮긴다(관문 11121105)
      await goToWatchlistAfterTrial(out.origin, loc, (p) => router.push(p), {
        afterHistory: afterSheetHistory, subscribe: wlUI.subscribe, limitSheetOpen: () => wlUI.getSnapshot().sheet?.kind === 'limit',
      });
      if (alive.current) setBusy(false);
      return;
    }
    setBusy(false);
    if (res.busy) return;
    if (res.ok && res.isPro) { if (onProConfirmed) onProConfirmed(); else if (keepOpenWhilePro) onClose(); return; } // 평소엔 위 effect 가 닫는다
    // 사용자가 스토어 시트를 직접 닫은 경우는 «실패»가 아니다 — 조용히 둔다.
    if (res.cancelled) {
      if (!retryReason && alive.current && !closedByUser.current && !res.isPro && retry.ask(selectedOffer)) return;
      showPrepaid();
      if (hardGate && alive.current && !closedByUser.current && !exitOffer && (shellPlatform() === 'android' || shellPlatform() === 'ios')) gateExit?.tryOpen(undefined, () => canOfferExit.current());
    }
    if (!res.ok && !res.cancelled) { markSessionError(); setNote(t.failed); }
  }, [busy, purchasePending, retry, moreRetry, purchase, noticeArm, t, funnelSrc, keepOpenWhilePro, onClose, onProConfirmed, router, loc, offerReal, purchaseOffer, preparedOffer, offerSrc, exitOffer, gateExit, bfSelected, trialScreen, trialDays, hardGate, onAskAction, showPrepaid, firstAction]);

  const handleSubscribe = () => {
    restoreFocus.tap();
    return subscribe(selectedOffer, offerSelected);
  };
  const handleRetry = async () => {
    const next = await retry.take();
    if (!next) return;
    if (next.reason === 'price') { setPicked('annual'); setOfferOn(false); }
    return subscribe(next.target, !!next.discount, next);
  };

  const handleRestore = async () => {
    if (busy) return;
    const none = restoreFocus.begin();
    setBusy(true);
    firstAction('restore');
    onAskAction?.('restore');
    setNote(t.restoring);
    const res = await restore(funnelSrc);
    setBusy(false);
    if (res.ok && res.isPro) { setNote(t.restored); onProConfirmed?.(); }
    else if (res.ok) {
      setNote(trialScreen && trialDays ? t.nothingToRestoreTrial(trialDays) : t.nothingToRestore);
      if (res.isPro === false && !res.busy && !res.cancelled && !res.error) none();
    } else { markSessionError(); setNote(t.failed); }
  };

  const go = useCallback((path: 'terms' | 'privacy') => {
    onAskAction?.(path);
    if (onNavigate) { onNavigate(path); return; }
    router.push(`/${loc}/app-view/${path}`);
  }, [router, loc, onNavigate, onAskAction]);

  const linksRef = useRef<HTMLDivElement>(null);
  useLineEdgeDots(linksRef, !waitingForC);

  // ── 초점: 열리면 닫기 버튼(첫 페인트에 보이는 컨트롤), 닫히면 연 자리로 ──
  //   시트 위에 떠도 초점이 아래 시트에 남아 Tab·스크린리더가 가려진 시트를 돌지 않게.
  const sheetRef = useRef<HTMLDivElement>(null);
  // 기존 cta_seen은 첫 전체 교차를 센다. Play 안내가 뒤늦게 들어온 뒤에도 누를 수 있는지는 별도로 한 번만 확인한다.
  const gateSampled = useRef(false);
  useEffect(() => {
    if (funnelSrc !== 'hard_gate_all' || !gateVisible || gateSampled.current || shellPlatform() !== 'android') return;
    const timer = window.setTimeout(() => {
      const sheet = sheetRef.current, button = ctaRef.current;
      if (!sheet || !button || document.visibilityState !== 'visible' || acted.current || sheet.scrollTop !== 0) return;
      gateSampled.current = true;
      const stage = existingGateCtaState(sheet, button);
      void funnel().then(m => m.trackFunnel(stage, { src: funnelSrc })).catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [funnelSrc, gateVisible]);

  const observation = useRef<CtaObservation>({ stage: null, scrolledAt: null });
  useLayoutEffect(() => {
    if (waitingForC || !gateVisible || !sheetRef.current || !ctaRef.current) return;
    return observePaywallCta(sheetRef.current, ctaRef.current, observation.current, stage => {
      void funnel().then(m => m.trackFunnel(stage, { src: funnelSrc })).catch(() => {});
    });
  }, [waitingForC, gateVisible, funnelSrc]);
  useEffect(() => {
    if (!missScreen || src === 'code_miss' || typeof document.addEventListener !== 'function') return;
    const take = (ev: Event) => {
      if (!alive.current || ev.defaultPrevented) return;
      const detail = (ev as CustomEvent<CodeMissInlineDetail | undefined>).detail;
      if (codeOpens.current < 1 || !detail || !(detail.startedAt >= codeOpenedAt.current)) return;
      const trials = detail.trials;
      const fresh = trials?.find(x => x.plan === trialPlan?.plan && x.product === productIdOf(trialPlan));
      if (!trials || !fresh || fresh.trialDays !== trialDays) return;   // 방금 다시 받은 체험 일수와 화면 표시가 다르면 받지 않는다
      // 어느 플랜이든 화면이 가진 체험 일수와 방금 다시 받은 일수가 다르면 받지 않는다 — 제목·버튼·고지는 연 때의 일수를 쓰므로(관문 12090719 ①)
      // 상품 식별자까지 같아야 같은 오퍼다 — 다른 상품의 자격으로 안내하지 않는다(관문 12090724 ①)
      if (plansRef.current.some(p => p.plan !== 'lifetime' && (trials.find(x => x.plan === p.plan && x.product === productIdOf(p))?.trialDays ?? -1) !== (p.trialDays ?? 0))) return;
      // 이 화면이 맨 위 모달일 때만 — 다른 시트에 가려져 있으면 받지 않는다(관문 12090713 ②)
      if (!onTop()) return;
      ev.preventDefault();
      setInlineTrials(trials);
      void funnel().then(m => m.trackFunnel('fr_judge', { src: 'cm_inline' })).catch(() => {});
      // 체험 버튼이 이미 보이면 움직이지 않는다(nearest)
      setTimeout(() => ctaRef.current?.scrollIntoView?.({ block: 'nearest' }), 0);
    };
    document.addEventListener(CODE_MISS_INLINE_EVENT, take);
    return () => document.removeEventListener(CODE_MISS_INLINE_EVENT, take);
  }, [missScreen, src, trialPlan?.plan, trialDays, onTop]);
  // 거두기는 화면 상태(플랜 선택 등)와 무관하게 늘 듣는다(관문 12090742 ②)
  useEffect(() => {
    if (typeof document.addEventListener !== 'function') return;
    const clear = () => setInlineTrials(null);
    document.addEventListener(CODE_MISS_INLINE_CLEAR_EVENT, clear);
    return () => document.removeEventListener(CODE_MISS_INLINE_CLEAR_EVENT, clear);
  }, []);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = returnFocus ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null);
    const id = window.setTimeout(() => {
      if (!restoreFocus.used.current) (hardGate ? sheetRef.current : closeBtnRef.current)?.focus({ preventScroll: true });
    }, 40);
    return () => {
      window.clearTimeout(id);
      if (back && document.contains(back)) {
        try { back.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    };
  }, [returnFocus, hardGate]);

  // ── Tab 을 페이월 안에서만 돈다(마지막 → 처음, 처음 → 마지막) ──
  const trapTab = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (retry.prompt && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRetry(); return; }
    if (hardGate && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeByUser(); return; }
    if (e.key !== 'Tab') return;
    const f = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.offsetParent !== null && !el.closest('[inert]'));
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || (hardGate && document.activeElement === sheetRef.current))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }, [hardGate, dismissAsk, closeByUser, retry.prompt, closeRetry]);

  // 열린 자리의 말로 이어 간다 — «내 종목» 한도 시트·PRO 카드에서 «광고 없이 봅니다»로 갑자기 바뀌지 않게.
  // 설정·가치 벽(기본 'ads')은 예전 그대로(+ «내 종목 100개» 한 줄). 알림 플래그가 꺼진 빌드의 'alerts' 는 «내 종목»으로 연다.
  const alertsLead = lead === 'alerts' && alerts;
  const watchlistLead = lead === 'watchlist' || (lead === 'alerts' && !alerts);
  const head0 = context
    ? { title: context.title, lede: context.lede, cta: context.cta }
    : keepOpenWhilePro
    ? { title: t.trialTitle, lede: t.trialLede, cta: t.ctaKeep }
    : alertsLead
    ? { title: t.alertsTitle, lede: t.alertsLede, cta: t.ctaPro }
    : watchlistLead
      ? { title: t.watchlistTitle, lede: t.watchlistLede, cta: t.ctaPro }
      : { title: t.title, lede: t.lede, cta: t.cta };
  // ★11/16 체험이 적용되는 플랜이면 버튼은 «7일 무료로 시작»(명시 CTA — 3.1.2). 첫 실행 페이월(trialHead)은 머리도 체험 중심
  // ★11/19 체험 머리 화면(첫 실행 first_run · 기존 사용자 안내 trial_announce — 체험이 적용될 때만). 11/16~18 iOS 열림 10·버튼 0 →
  //   가격보다 가치·«오늘 무료» 일정이 먼저 보이게: 머리 설명 대신 가치 3줄(체크) · 연간 카드 위 · 버튼 바로 위 체험 일정 3단(가격·자동 갱신·해지 장소).
  //   결제(구매 호출·패키지·선택 규칙)는 그대로 — 화면 표현만. 체험이 없거나 다른 화면이면 예전 그대로
  const head1 = !trialDays ? head0
    : trialScreen ? { title: t.trialHeadTitle(trialDays), lede: '', cta: t.ctaTrial(trialDays) }
    : { ...head0, cta: t.ctaTrial(trialDays) };
  const head = bfSelected && bfCard ? { ...head1, cta: bfc.cta(bfCard.offer) } : head1;
  // 해지하는 곳 — 네이티브 앱은 window.Capacitor(동기). 웹·미리보기·시험은 «기기의 구독 관리»
  const storeOs = (() => {
    if (!trialScreen) return 'other' as const;
    try {
      const pf = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.();
      return pf === 'ios' ? 'ios' as const : pf === 'android' ? 'android' as const : 'other' as const;
    } catch { return 'other' as const; }
  })();
  // 체험 화면에서 다른 카드를 눌러도 연간은 같은 자리에 둔다.
  const samplePaidOnly = funnelSrc === 'hard_gate_onestock' && !plans.some(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0);
  const shownPlans = trialFirst ? [...plans].sort((a, b) => (a.plan === 'annual' ? 0 : 1) - (b.plan === 'annual' ? 0 : 1)) : plans;

  if (waitingForC) return <></>;
  return (
    <div ref={overlayRef} className={s.overlay} data-pro-paywall data-paywall-src={context ? funnelSrc : undefined} onClickCapture={prepaid ? e => {
      if (e.target instanceof Element && e.target.closest('button') && !e.target.closest('[data-india-prepaid]')) setPrepaid(false);
    } : undefined} role="dialog" aria-modal="true" aria-label={head.title} onKeyDown={trapTab}>
      <div className={receiptTrial ? `${s.sheet} ${s.receiptTrial}` : s.sheet} inert={adPass?.busy || !!retry.prompt || undefined} ref={sheetRef} tabIndex={hardGate ? -1 : undefined} style={hardGate ? { outline: 'none' } : undefined}>
        {/* 닫기 — 첫 페인트에 보이고 44×44 이상 (Play 요건) */}
        {(!hardGate || dismissAsk || exitOffer) && <button ref={closeBtnRef} type="button" className={s.close} onClick={closeByUser} disabled={dismissAsk || exitOffer ? busy || purchasePending : undefined} data-ask-dismiss={dismissAsk ? '' : undefined} aria-label={t.close}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>}

        <div className={s.head}>
          {(src === 'code_miss' || inlineMiss) && missScreen && <p className={s.codeMiss}>{CODE_MISS_INTRO[loc](trialDays)}</p>}
          <span className={s.eyebrow}>{trialAnnounce && trialHead && trialDays && !context && !keepOpenWhilePro ? t.trialAnnounceEyebrow : t.eyebrow}</span>
          {/* ★11/11 만료 페이월 제목엔 날짜가 들어간다 — 한국어가 «11 / 월»로 갈라지지 않게 낱말 단위 줄바꿈(그 모드에서만) */}
          <h1 className={s.title} style={context ? { wordBreak: 'keep-all' } : undefined}>{head.title}</h1>
          {(head.lede || !trialScreen) && <p className={s.lede}>{head.lede}</p>}
        </div>

        {oneStockTicker && funnelSrc === 'hard_gate_onestock' && <p data-one-stock-gate="" className={s.gateValue}>{oneStockCopy(loc).gate(oneStockTicker, (trialDays ?? 0) > 0)}</p>}
        {card && <div className={s.gateValue} data-gate-value="">
          <p className={s.gateInsight}>{card.kind !== 'adback' && <><strong>{card.ticker}</strong> · </>}{card.why}</p>
          {receipt && <p className={s.fine} data-gate-receipt="">{receipt}</p>}
          <p className={s.gateBridge}>{card.kind === 'adback' ? GATE_AD_BACK[loc][1] : GATE_VALUE_BRIDGE[loc]}</p>
        </div>}

        {/* ★11/11 체험 만료 뒤 — «체험 동안»(실제 값만) · «무료 플랜에서 달라지는 것». 없는 값의 줄은 lib/app/trialExpired 가 뺀다 */}
        {context ? context.sections.map((sec, si) => (
          <div key={sec.label} data-paywall-section={si}>
            <p className={s.fine} style={{ textAlign: 'left', marginTop: 4 }}>{sec.label}</p>
            <ul className={s.benefits} style={{ wordBreak: 'keep-all' }}>
              {sec.items.map((b, i) => (
                <li key={b} className={si === 0 && i === 0 ? `${s.benefit} ${s.benefitLead}` : s.benefit}>{b}</li>
              ))}
            </ul>
          </div>
        )) : trialScreen ? (
        /* ★11/19 체험 화면 — 미국 주식 앱 핵심 가치 3줄(체크). 셋째 줄은 «내 종목» 한도(PRO 실제 혜택) */
        <ul className={loc === 'ko' ? `${s.vals} ${s.ko}` : s.vals} data-trial-vals="">
          {[...t.trialVals, t.trialWatchlist].map((b, i) => (
            <li key={b} className={i === 0 ? `${s.val} ${s.valLead}` : s.val}>{b}</li>
          ))}
        </ul>
        ) : (
        /* 담는 것 — 아이콘도 칩도 없이 가는 선으로만 나눈다. 덜어낸 만큼 가격이 산다. */
        <ul className={s.benefits}>
          {(() => {
            // 열린 자리의 혜택이 첫 줄(굵게). 알림 줄은 알림이 실제로 켜진 빌드에서만 — 없는 기능을 팔지 않는다.
            //   «내 종목»에서 열렸으면 시트와 같은 한 줄씩(내 종목 100개 · 광고 없음) — 설명 문장을 늘어놓지 않는다(대표 9/29)
            const list = alertsLead ? [t.alerts, t.watchlist, t.noAds]
              : watchlistLead ? [t.watchlist, ...(alerts ? [t.alerts] : []), t.noAds]
              : [...t.benefits, t.watchlist, ...(alerts ? [t.alerts] : [])];
            return list.map((b, i) => (
              <li key={b} className={i === 0 ? `${s.benefit} ${s.benefitLead}` : s.benefit}>{b}</li>
            ));
          })()}
        </ul>
        )}

        {/* 가격 — 스토어가 준 현지화 문자열만 쓴다.
            ★11/9 연간·평생이 «스토어에 있을 때만» 플랜 카드 3장(기본 선택 연간). 없으면 아래 예전 가격 한 줄 그대로. */}
        {multi || offer || bfCard ? (
          <div className={s.plans} role="radiogroup" aria-label={t.plansLabel}>
            {/* ★11/26 블프 연간 첫 1년 50% — 맨 위 한 장(기본 선택). 할인가·기간·이후 정가를 카드에, 자동 갱신·해지·결제 확인 위치는 아래 고지문에 */}
            {bfCard && (
              <button
                type="button"
                role="radio"
                aria-checked={bfSelected}
                data-plan="annual-bf"
                data-offer="bf"
                className={bfSelected ? `${s.plan} ${s.planOn}` : s.plan}
                onClick={() => { if (!bfSelected) firstAction('plan_change'); setBfPick(true); setOfferOn(false); }}
              >
                <span className={s.planMain}>
                  <span className={s.planName}>
                    {bfc.name}
                    <span className={s.planBadge}>{bfc.badge}</span>
                  </span>
                  <span className={s.planSub}>{bfc.sub(bfCard.regular)}</span>
                </span>
                <span className={s.planPrice}>
                  <span className={s.planAmt}>{bfCard.offer}</span>
                  <span className={s.planPer}>/ {bfc.per}</span>
                </span>
              </button>
            )}
            {/* ★11/12 체험 만료자 첫 달 할인 — 맨 위 한 장. 첫 달 가격·그 뒤 정가 갱신을 카드에, 기간·해지 고지는 아래 안내문에 */}
            {offer && (
              <button
                type="button"
                role="radio"
                aria-checked={offerSelected}
                ref={priceCard}
                data-plan="monthly-offer"
                data-offer={week ? 'codeuser_week' : 'expired'}
                className={offerSelected ? `${s.plan} ${s.planOn}` : s.plan}
                onClick={() => { if (!offerSelected) firstAction('plan_change'); setOfferOn(true); setBfPick(false); }}
              >
                <span className={s.planMain}>
                  <span className={s.planName}>
                    {week?.name ?? oc.name}
                    {offer.pct != null && <span className={s.planBadge}>{oc.badge(offer.pct)}</span>}
                  </span>
                  <span className={s.planSub}>{week ? week.terms(offer.regularPriceString) : oc.then(offer.regularPriceString)}</span>
                </span>
                <span className={s.planPrice}>
                  <span className={s.planAmt}>{offer.priceString}</span>
                  <span className={s.planPer}>/ {week?.period ?? oc.firstMonth}</span>
                </span>
              </button>
            )}
            {shownPlans.map((p) => {
              const on = !offerSelected && !bfSelected && p.plan === selected;
              const name = p.plan === 'annual' ? t.planAnnual : p.plan === 'lifetime' ? t.planLifetime : t.planMonthly;
              const per = p.plan === 'annual' ? t.perYear : p.plan === 'monthly' ? t.perMonth : null;
              const sub0 = p.plan === 'annual'
                ? (p.pricePerMonthString ? t.monthlyEq(p.pricePerMonthString) : null)
                : p.plan === 'lifetime' ? t.lifetimeSub : null;
              // ★11/16 체험이 적용되는 카드엔 «7일 무료 체험»을 덧붙인다(카드의 속성 — 토글 아님)
              const badge = p.plan !== 'lifetime' && p.trialDays ? t.trialBadge(p.trialDays) : null;
              const sub = (trialFirst ? [badge, sub0] : [sub0, badge]).filter(Boolean).join(' · ');
              return (
                <button
                  key={p.plan}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-plan={p.plan}
                  className={on ? `${s.plan} ${s.planOn}` : s.plan}
                  onClick={() => { if (!on) firstAction('plan_change'); setOfferOn(false); setBfPick(false); setPicked(p.plan); onAskAction?.(p.plan); }}
                >
                  <span className={s.planMain}>
                    <span className={s.planName}>
                      {name}
                      {p.plan === 'annual' && savePct != null && <span className={s.planBadge}>{t.save(savePct)}</span>}
                    </span>
                    {sub && <span className={s.planSub}>{sub}</span>}
                  </span>
                  <span className={s.planPrice}>
                    <span className={s.planAmt}>{p.priceString}</span>
                    {per && <span className={s.planPer}>/ {per}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
        <div className={s.priceCard}>
          {shownPrice ? (
            <>
              <span className={s.price}>{shownPrice}</span>
              <span className={s.period}>/ {t.perMonth}</span>
            </>
          ) : (
            <span className={s.priceMuted}>{ready ? t.unavailable : '···'}</span>
          )}
        </div>
        )}

        {/* ★11/16 무료 체험 조건 — 결제 버튼 바로 위, 본문 크기(작은 글씨 아님). 체험이 적용될 때만 */}
        {trialDays && trialPlan && trialScreen ? (
          /* ★11/19 체험 일정 3단 — 결제 버튼 바로 위, 본문 크기. 오늘 무료 · 종료 24시간 전까지 해지하면 결제 없음(해지 장소) · N일 뒤 가격·주기·자동 갱신. */
          <ol className={loc === 'ko' ? `${s.steps} ${s.ko}` : s.steps} data-trial-days={trialDays} data-trial-steps="">
            {t.trialSteps(trialDays, trialPlan.priceString, trialPlan.plan, t.cancelPlace[storeOs]).map(([when, what], i) => (
              <li key={i} className={i === 2 ? `${s.step} ${s.stepPay}` : s.step}>
                <span className={s.stepWhen}>{when}</span>
                <span className={s.stepWhat}>{what}</span>
              </li>
            ))}
          </ol>
        ) : trialDays && trialPlan ? (
          <p className={s.trialTerms} data-trial-days={trialDays}>{t.trialTerms(trialDays, trialPlan.priceString, trialPlan.plan)}</p>
        ) : null}

        {noticeArm === 't' && <p className={s.playNotice} data-play-notice="">{PLAY_NOTICE_COPY[loc]}</p>}
        {/* ★12/17 대표 «체험 극단적으로» — 결제 버튼 바로 위 신뢰 한 줄. 조건은 아래 «오늘은 결제되지 않습니다» 안내(trialFine)와 같다 */}
        {trialDays && trialPlan && !offerSelected && !bfSelected ? (
          <p className={s.trustLine} lang={loc} data-trust-line="">
            {TRUST_LINE[loc]}
            {gateVisible && !previewPlans && <TrialReminderLine eligible={trialDays === 7 && selectedOffer?.trialDays === 7} locale={loc} src={funnelSrc} counted={reminderSeen} />}
          </p>
        ) : null}

        <button
          type="button"
          ref={ctaRef}
          className={s.cta}
          onClick={handleSubscribe}
          disabled={busy || purchasePending || (offerSelected || bfSelected ? false : multi ? (!selectedOffer && !previewPlans) : (!monthly && !previewPrice))}
        >
          {busy || purchasePending ? t.ctaBusy : offerSelected && week ? week.name : head.cta}
        </button>

        {onS1Shown && <button type="button" className={s.s1Free} data-s1-free="" disabled={busy || purchasePending} onClick={closeByUser}>
          {loc === 'ko' ? '먼저 1개 무료로 보기' : loc === 'ja' ? 'まず1銘柄を無料で見る' : 'View one stock for free first'}
        </button>}

        {prepaid && prepaidEligible &&
          <IndiaPrepaidCard locale={locale === 'hi' ? 'hi' : loc} dismiss={() => setPrepaid(false)}
            shown={prepaidShown} paywallOpen={() => alive.current && !closedByUser.current}
            busy={busy || purchasePending} onStart={() => setNote(null)} onError={() => { markSessionError(); setNote(t.failed); }} />}

        {note && <p className={s.note} role="status">{note}</p>}

        {/* ★2026-10-05 «코드가 있으신가요? 🎟 쿠폰 코드 입력» — 결제 단추보다 조용하게(네이티브·프리뷰에서만). components/app/RedeemCodeLink */}
        <RedeemCodeLink locale={loc} src={funnelSrc} onOpen={() => { restoreFocus.clear(); codeOpens.current += 1; codeOpenedAt.current = Date.now(); setInlineTrials(null); firstAction('code'); onAskAction?.('code'); }}
          onPurchased={onAskAction && (() => onAskAction('buy'))}>
          {adPass?.eligible && <button ref={adButtonRef} type="button" className={redeemStyles.btn} disabled={busy || purchasePending || adPass.busy}
            onClick={() => { firstAction('ad'); onAskAction?.('ad'); return adPass.start(); }}>{adPass.label}</button>}
        </RedeemCodeLink>

        <p className={s.fine} data-bf-pw-fine={bfSelected ? '' : undefined}>{bfSelected && bfCard ? bfc.fine(bfCard.offer, bfCard.regular) : offerSelected && offer ? (week ? week.terms(offer.regularPriceString) : oc.fine(offer.priceString, offer.regularPriceString)) : trialDays && trialPlan ? t.trialFine(trialDays, trialPlan.priceString, trialPlan.plan) : multi ? planFineLine(loc, t, selected) : fineLine(loc, t)}</p>
        {/* 관문(신규 설치 체험 필수) — Google Play 구독 정책: 앱 이용에 구독이 필요함을 분명히 고지 */}
        {/* ★12/10 «무료 체험 포함»은 표시된 플랜에 실제 체험이 있을 때만(자격 없는 계정에 체험 고지 금지 · 관문 12100647 ①) */}
        {hardGate && !dismissAsk && <p className={s.fine} data-hard-gate-notice>{samplePaidOnly || !plans.some((p) => (p.trialDays ?? 0) > 0)
          ? (loc === 'ko' ? 'SIGNUM 앱은 PRO 구독 또는 쿠폰 코드로 이용할 수 있습니다.' : loc === 'ja' ? 'SIGNUMアプリはPRO定期購読またはクーポンコードでご利用いただけます。' : 'SIGNUM requires a PRO subscription or a coupon code to use.')
          : loc === 'ko' ? 'SIGNUM 앱은 PRO 구독(무료 체험 포함) 또는 쿠폰 코드로 이용할 수 있습니다.' : loc === 'ja' ? 'SIGNUMアプリはPRO定期購読（無料体験を含む）またはクーポンコードでご利用いただけます。' : 'SIGNUM requires a PRO subscription (free trial included) or a coupon code to use.'}</p>}

        <div ref={linksRef} className={s.links}>
          <button type="button" className={s.link} onClick={handleRestore} disabled={busy}>
            {t.restore}
          </button>
          <span className={s.dot} data-sep="" aria-hidden="true">{t.and}</span>
          <button type="button" className={s.link} onClick={() => go('terms')}>{t.terms}</button>
          <span className={s.dot} data-sep="" aria-hidden="true">{t.and}</span>
          <button type="button" className={s.link} onClick={() => go('privacy')}>{t.privacy}</button>
        </div>
        {gateAsk && <GateAskCard locale={loc} visible={gateVisible} trial={!!trialDays} blocked={!!retry.prompt} />}
      </div>
      {retry.prompt && <PlayRetrySheet locale={loc} reason={retry.prompt.reason} blocked={retry.blocked} waiting={retry.waiting}
        annual={retryAnnual && {
          price: t.planAnnual + ' · ' + t.monthlyEq(retryAnnual.pricePerMonthString!),
          terms: t.trialTerms(7, retryAnnual.priceString, 'annual'), cta: t.ctaTrial(7),
        }}
        choose={choice => {
          if (!retry.choose(choice)) return;
          if (adPass?.eligible) focusAdAfterRetry.current = true;
          else if (!hardGate || dismissAsk) closeNormally();
          else ctaRef.current?.focus({ preventScroll: true });
        }}
        manage={retry.manage} retry={handleRetry} close={closeRetry} />}
    </div>
  );
}
