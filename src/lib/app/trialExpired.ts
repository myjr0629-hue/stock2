// ============================================================================
// 체험 «만료 뒤» 첫 실행 1회 페이월 (2026-11-11) — 순수 모듈(화면·시험이 같이 쓴다)
// ----------------------------------------------------------------------------
// 왜: 10/12 이후 체험 139명 중 123명이 자동 갱신을 꺼 두었다. 첫 만료 11/12.
//   만료 순간에 «체험 동안 쓴 것(실제 값) + 무료로 바뀌며 달라지는 것»을 보이고 기존 ProPaywall(연간 기본 선택·구매 복원)로 잇는다.
//   마지막 3일 시트·갱신 끈 직후 1회(lib/app/trialRenewalOff)는 «체험 중»에만 뜬다 — 이 모듈은 «체험이 끝난 뒤»만 본다(겹침 없음).
// 판정은 RevenueCat 고객 정보만으로(RC 권한 'pro'):
//   · 활성 'pro' 없음 · 활성 구독(activeSubscriptions) 없음 — 유료·평생·코드 체험 중(애플 오퍼 코드·Play 프로모션)·체험 중은 전부 제외
//   · entitlements.all.pro: isActive=false · periodType=TRIAL · willRenew=false · 결제 문제(billingIssueDetectedAt)는 안드로이드만 제외
//     (12/30: 한국 iPhone 은 유료 전환 동의가 없으면 «결제 문제»로 끝난다 — 갱신을 켜 둔, 가장 살 뜻이 있던 사람이 빠지고 있었다. 유예까지 지나 권한이 끝난 뒤만 본다)
//   · 시험 고객(isSandbox — TestFlight·Play 라이선스 테스터) 제외 · 가족 공유 제외 · 스토어=기기
//   · 만료가 «최근»(TRIAL_EXPIRED_RECENT_MS 안) — 오래전 만료자에게 갑자기 뜨지 않는다
//   · 체험 기간당 한 번(기기 저장 «기간|현지 날짜») · 오늘 체험 시트(D-3·조기)를 이미 봤으면 내일로(하루 1회 상한 공유)
// 원칙: 실제 값만(기기의 내 종목 수·사용일 기록·운영 실적 채점). 없으면 줄을 지운다. 가격은 페이월이 스토어 문자열로만.
// ============================================================================
import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import { expiredOfferEligible } from './expiredOffer';
import { PRO_ENTITLEMENT_ID } from '@/config/iap';
import type { TrialStore } from '@/lib/app/trialConsent';
import { localDayKey } from '@/lib/app/trialRenewalOff';
import { FREE_LIMIT, MAX_ITEMS } from '@/lib/app/watchlist';
import { toTrialSaveLocale, trialEndDateText } from '@/lib/app/trialSaveDate';
import { FREE_ROWS } from '@/lib/guruLens/access';
import { calendarScorecardSummary, calendarScorecardWeek } from '@/lib/earnings/calendarScorecardDisplay';
import { addDaysYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';

export const TRIAL_EXPIRED_STORAGE_KEY = 'signumhq.trialExpired.v1';
/** 만료 뒤 이 기간 안에 앱을 연 사람만(그 뒤엔 «막 만료»가 아니다) */
export const TRIAL_EXPIRED_RECENT_MS = 14 * 24 * 60 * 60 * 1000;
/** 대가 렌즈 PRO 순위 수(ProPaywall «대가 렌즈 순위 10위까지(무료는 3위)»와 같은 값) */
export const PRO_LENS_ROWS = 10;

export type TrialExpiredNotice = { store: TrialStore; startedAt: number; expiresAt: number; period: string; mark: string };
/** 같은 날 다른 체험 시트를 봤는지 — trialRenewalOff 의 두 저장 표식(«기간|날짜») */
export type TrialSheetMarks = { offSeen: string | null; early: string | null };

function markDay(mark: string | null | undefined): string | null {
  const i = mark ? mark.lastIndexOf('|') : -1;
  return mark && i >= 0 ? mark.slice(i + 1) : null;
}
function markPeriod(mark: string | null | undefined): string | null {
  if (!mark) return null;
  const i = mark.lastIndexOf('|');
  return i >= 0 ? mark.slice(0, i) : mark;
}

type Info = Pick<CustomerInfo, 'entitlements'> & Partial<Pick<CustomerInfo, 'activeSubscriptions'>>;

export function trialExpiredNotice(info: Info | null | undefined, platform: string, now: number, seen: string | null, day: string = localDayKey(now), marks: TrialSheetMarks = { offSeen: null, early: null }, recentMs = TRIAL_EXPIRED_RECENT_MS): TrialExpiredNotice | null {
  if (!info || !Number.isFinite(now)) return null;
  // 지금 PRO(유료·평생·체험·코드 체험)거나 활성 구독이 하나라도 있으면 «만료자»가 아니다
  if (info.entitlements?.active?.[PRO_ENTITLEMENT_ID]) return null;
  if (Array.isArray(info.activeSubscriptions) && info.activeSubscriptions.length > 0) return null;
  const pro = info.entitlements?.all?.[PRO_ENTITLEMENT_ID];
  if (!pro || pro.isActive !== false || pro.periodType !== 'TRIAL' || pro.willRenew !== false) return null;
  if ((pro.billingIssueDetectedAt && pro.store !== 'APP_STORE') || pro.isSandbox === true || pro.ownershipType === 'FAMILY_SHARED') return null;
  const store = pro.store;
  if (!((store === 'APP_STORE' && platform === 'ios') || (store === 'PLAY_STORE' && platform === 'android'))) return null;
  const startedAt = Date.parse(pro.latestPurchaseDate ?? '');
  const expiresAt = Date.parse(pro.expirationDate ?? '');
  if (!Number.isFinite(startedAt) || !Number.isFinite(expiresAt) || expiresAt <= startedAt || expiresAt > now || now - expiresAt > recentMs) return null;
  const period = `${startedAt}:${expiresAt}`;
  if (markPeriod(seen) === period) return null;                                   // 이 체험 기간에 이미 봤다
  if (markDay(marks.offSeen) === day || markDay(marks.early) === day) return null; // 오늘 체험 시트를 봤다 → 내일
  return { store, startedAt, expiresAt, period, mark: `${period}|${day}` };
}

export function codeuserWeekNotice(info: Info | null | undefined, platform: string, now: number, seen: string | null, marks?: TrialSheetMarks) {
  if (!expiredOfferEligible(info)) return null;
  // 갱신을 켜 뒀는데 결제·동의가 안 돼 끝난 사람은 무료 주가 아니라 «첫 달 할인»으로 — 한국에서 무료 주를 또 주면 같은 동의 문제로 다시 끝난다(12/30)
  if (info?.entitlements?.all?.[PRO_ENTITLEMENT_ID]?.billingIssueDetectedAt) return null;
  return trialExpiredNotice(info, platform, now, seen, undefined, marks, 120 * 86400_000);
}

/** 첫 읽기(캐시일 수 있음)와 새로 읽기(캐시 비운 뒤)가 같은 만료 기간을 가리킬 때만 */
export function verifiedTrialExpiredNotice(initial: Info, fresh: Info, platform: string, now: number, seen: string | null, day: string = localDayKey(now), marks?: TrialSheetMarks): TrialExpiredNotice | null {
  const a = trialExpiredNotice(initial, platform, now, seen, day, marks);
  const b = trialExpiredNotice(fresh, platform, now, seen, day, marks);
  return a && b && a.period === b.period && a.store === b.store ? b : null;
}

/** 체험 기간 안의 «서로 다른 사용일» 수 — 기록(JSON 배열 YYYY-MM-DD, 기기 현지 날짜)이 없거나 깨졌으면 0.
 *  기록엔 시각이 없어 시작일·만료일 당일은 체험 전·후일 수 있다 → 두 날을 빼고 «사이»만 센다(관문 11111813 ② — 적게 말할지언정 부풀리지 않는다) */
export function trialUsageDays(raw: string | null | undefined, startedAt: number, expiresAt: number): number {
  let days: unknown;
  try { days = JSON.parse(raw || '[]'); } catch { return 0; }
  if (!Array.isArray(days)) return 0;
  const from = localDayKey(startedAt), to = localDayKey(expiresAt);
  return new Set(days.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > from && d < to)).size;
}
/** 사용일 줄은 이틀 이상일 때만(하루는 «쓴 것»이라 말하기 어렵다) */
export const TRIAL_USAGE_MIN_DAYS = 2;

// ── 체험 «동안»의 실적 채점(관문 11111805 ③) ──────────────────────────────
//   앱을 연 날의 «이번 주·지난주»는 체험이 끝난 뒤일 수 있다 → 만료일이 든 주의 «바로 앞 주»(월~금 전부 만료 전)만 쓴다.
//   기준 종가(월요일 장 전 발표 = 직전 금요일 종가)와 반응 종가(금요일 장후 = 다음 거래일)까지 전부 체험 안일 때만(관문 11111813 ①·11111816).
//   표본이 작으면(10종목 미만) 줄을 그리지 않는다. 날짜는 그 주 월~금을 그대로 적는다(«이번 주» 같은 상대 말 없음).
export type TrialExpiredScore = { n: number; within: number; week: string };
export const TRIAL_EXPIRED_SCORE_MIN_N = 10;
/** 체험 동안 «다 끝난» 채점 주의 월요일(YYYY-MM-DD) — 만료일이 든 주의 앞 주. 단 그 주 금요일 장후 발표의 반응 종가는 다음 거래일
 *  (휴일이면 더 뒤)에 확정되므로, 만료 ET 날짜가 «그 주 월요일 + 10일»(다음 주 목요일)보다 앞이면 한 주 더 앞으로 간다(관문 11111816·11111838 — 연휴 여유) */
export function trialExpiredScoreWeek(expiresAt: number): string {
  const exp = etDateOf(expiresAt);
  const week = addDaysYmd(calendarScorecardWeek(exp), -7);
  return exp < addDaysYmd(week, 10) ? addDaysYmd(week, -7) : week;
}
export async function trialExpiredScorecard(read: (week: string) => Promise<unknown>, startedAt: number, expiresAt: number): Promise<TrialExpiredScore | null> {
  try {
    const week = trialExpiredScoreWeek(expiresAt);
    // 그 주 월요일 장 전 발표의 기준 종가는 직전 거래일(금요일, 휴장이면 더 앞) — 연휴까지 덮도록 체험이 «앞 주 월요일»까지 시작했어야 한다(관문 11111816·11111838)
    if (!Number.isFinite(startedAt) || etDateOf(startedAt) > addDaysYmd(week, -7)) return null;
    const s = calendarScorecardSummary(await read(week), week);
    return s && s.n >= TRIAL_EXPIRED_SCORE_MIN_N ? { n: s.n, within: s.withinCount, week } : null;
  } catch { return null; }
}
const ymd = (w: string, add: number) => { const d = addDaysYmd(w, add); return { m: Number(d.slice(5, 7)), d: Number(d.slice(8, 10)) }; };
const EN_MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const COPY = {
  ko: {
    title: (d: string) => `PRO 무료 체험이 ${d}에 끝났어요`,
    lede: '지금은 무료 플랜이에요. 요금제를 고르면 체험 때처럼 다시 씁니다.',
    used: '체험 동안',
    days: (n: number) => `${n}일 동안 SIGNUM을 열었어요`,
    scorecard: (c: TrialExpiredScore) => { const a = ymd(c.week, 0), b = ymd(c.week, 4); return `${a.m}/${a.d}~${b.m}/${b.d} 실적 채점: ${c.n}종목 중 ${c.within}종목이 발표 전 예상 변동폭 안`; },
    lost: '무료 플랜에서 달라지는 것',
    watchMany: (n: number) => `담아 둔 내 종목 ${n}개 — 무료는 ${FREE_LIMIT}개까지라 더 담을 수 없어요`,
    watchFew: (n: number) => `담아 둔 내 종목 ${n}개 · 무료는 ${FREE_LIMIT}개까지 (PRO ${MAX_ITEMS}개)`,
    watchLimit: `내 종목은 ${FREE_LIMIT}개까지 (PRO ${MAX_ITEMS}개)`,
    data: 'AI 분석·기관 보유는 광고를 본 뒤 1시간씩 열려요',
    lens: `대가 렌즈 순위는 ${FREE_ROWS}위까지 (PRO ${PRO_LENS_ROWS}위)`,
    ads: '배너·전면 광고가 다시 나와요',
    cta: 'PRO 다시 시작하기',
  },
  en: {
    title: (d: string) => `Your PRO free trial ended ${d}`,
    lede: 'You’re on the free plan now. Pick a plan to use PRO the way you did in your trial.',
    used: 'During your trial',
    days: (n: number) => `You opened SIGNUM on ${n} days`,
    scorecard: (c: TrialExpiredScore) => { const a = ymd(c.week, 0), b = ymd(c.week, 4); return `Earnings scorecard, ${EN_MON[a.m]} ${a.d}–${a.m === b.m ? '' : `${EN_MON[b.m]} `}${b.d}: ${c.within} of ${c.n} stocks moved within the expected range`; },
    lost: 'What changes on the free plan',
    watchMany: (n: number) => `${n} stocks in your watchlist — the free plan holds ${FREE_LIMIT}, so you can’t add more`,
    watchFew: (n: number) => `${n} ${n === 1 ? 'stock' : 'stocks'} in your watchlist · free holds ${FREE_LIMIT} (${MAX_ITEMS} with PRO)`,
    watchLimit: `Watchlist holds ${FREE_LIMIT} stocks (${MAX_ITEMS} with PRO)`,
    data: 'AI analysis and institutional holdings open for 1 hour after an ad',
    lens: `Investor Lenses: top ${FREE_ROWS} only (PRO: top ${PRO_LENS_ROWS})`,
    ads: 'Banner and full-screen ads come back',
    cta: 'Get PRO back',
  },
  ja: {
    title: (d: string) => `PROの無料体験は${d}に終了しました`,
    lede: '現在は無料プランです。プランを選ぶと、体験中と同じように使えます。',
    used: '体験中に',
    days: (n: number) => `${n}日間SIGNUMを開きました`,
    scorecard: (c: TrialExpiredScore) => { const a = ymd(c.week, 0), b = ymd(c.week, 4); return `${a.m}/${a.d}〜${b.m}/${b.d}の決算採点：${c.n}銘柄中${c.within}銘柄が発表前の想定変動幅内`; },
    lost: '無料プランで変わること',
    watchMany: (n: number) => `登録中のマイ銘柄${n}銘柄 — 無料は${FREE_LIMIT}銘柄までのため追加できません`,
    watchFew: (n: number) => `登録中のマイ銘柄${n}銘柄 · 無料は${FREE_LIMIT}銘柄まで（PROは${MAX_ITEMS}銘柄）`,
    watchLimit: `マイ銘柄は${FREE_LIMIT}銘柄まで（PROは${MAX_ITEMS}銘柄）`,
    data: 'AI分析・機関保有は広告視聴後に1時間ずつ開きます',
    lens: `投資家レンズは${FREE_ROWS}位まで（PROは${PRO_LENS_ROWS}位）`,
    ads: 'バナー広告・全画面広告が再び表示されます',
    cta: 'PROを再開する',
  },
} as const;

export function trialExpiredCopy(locale: string) { return COPY[toTrialSaveLocale(locale)]; }

/** 페이월 머리·두 묶음(실제 값만 — 없는 값의 줄은 빠진다). 화면(ProPaywall context)과 시험이 같은 결과를 쓴다 */
export type TrialExpiredContext = { title: string; lede: string; cta: string; sections: { label: string; items: string[] }[] };
//   내 종목 수는 «체험 동안» 묶음에 넣지 않는다(체험 전에 담은 종목일 수 있다 — 관문 11111805 ②). 지금 담겨 있는 수로 «달라지는 것»에만.
export function trialExpiredContext(locale: string, v: { expiresAt: number; usageDays: number; watchCount: number; score: TrialExpiredScore | null }): TrialExpiredContext {
  const c = trialExpiredCopy(locale);
  const used: string[] = [];
  if (Number.isInteger(v.usageDays) && v.usageDays >= TRIAL_USAGE_MIN_DAYS) used.push(c.days(v.usageDays));
  const sc = v.score;
  if (sc && /^\d{4}-\d{2}-\d{2}$/.test(sc.week) && Number.isInteger(sc.n) && sc.n >= TRIAL_EXPIRED_SCORE_MIN_N && Number.isInteger(sc.within) && sc.within >= 0 && sc.within <= sc.n) used.push(c.scorecard(sc));
  const wc = Number.isInteger(v.watchCount) ? v.watchCount : 0;
  const lost = [wc > FREE_LIMIT ? c.watchMany(wc) : wc > 0 ? c.watchFew(wc) : c.watchLimit, c.data, c.lens, c.ads];
  return {
    title: c.title(trialEndDateText(v.expiresAt, locale).replace(/ /g, ' ')),
    lede: c.lede,
    cta: c.cta,
    sections: [...(used.length ? [{ label: c.used, items: used }] : []), { label: c.lost, items: lost }],
  };
}
