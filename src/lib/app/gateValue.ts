import { fetchResponseWithDeadline } from './requestDeadline';
import type { Loc } from '@/lib/todayPicks/types';
import type { PicksView } from '@/lib/todayPicks/view';

export interface GateReceipt {
  ticker: string;
  implied: number;
  actual: number;
  date: string;
}

function validReceipt(r: GateReceipt | undefined): r is GateReceipt {
  return !!r && typeof r.ticker === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(r.ticker)
    && Number.isFinite(r.implied) && r.implied > 0 && Number.isFinite(r.actual)
    && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date);
}

export const GATE_CARD_KINDS = ['mine', 'mineai', 'whypop'] as const;   // 서버가 주는 카드
export type GateCardKind = (typeof GATE_CARD_KINDS)[number] | 'adback';   // adback = ★1/1 기기 안에서만 — 광고로 하루 이용한 적이 있는 사람

export interface GateValue {
  locale: Loc;
  ticker: string;
  why: string;
  expiresAt?: number;
  /** ★12/10 «내 종목 다음 사건» 카드(lib/app/gateMyStock) — 계측 변형 'mine' */
  kind?: GateCardKind;   // whypop = ★12/22 인기 종목이 오늘 움직인 이유(내 종목 카드가 없을 때) · mineai = ★12/22 본인 종목의 저장된 AI 해석(services/gateMyInsight)
  receipt?: GateReceipt;
}

export const GATE_VALUE_BRIDGE: Record<Loc, string> = {
  ko: 'PRO에서 내 종목의 해석을 매일 확인하세요.',
  en: 'Get daily insights on your stocks with PRO.',
  ja: 'PROで気になる銘柄の解説を毎日チェック。',
};

/** ★2027-01-01 광고를 보고 하루 이용한 적이 있는 사람. 7일 체험을 받을 수 있을 때만 쓴다. */
export const GATE_AD_BACK: Record<Loc, [string, string]> = {
  ko: ['지난번에는 광고를 보고 PRO를 하루 쓰셨습니다.', '체험을 시작하면 7일 동안 광고 없이 씁니다.'],
  en: ['Last time, you watched ads for one day of PRO.', 'The free trial gives you 7 days with no ads.'],
  ja: ['前回は広告を見て、PROを1日使いました。', '体験を始めると、7日間は広告なしで使えます。'],
};

export const GATE_VALUE_MAX_AGE_MS = 72 * 3600_000;

export function selectGateValue(view: PicksView, locale: Loc, now = new Date()): GateValue | null {
  // ★12/4 «오늘 볼 것»은 장 마감 뒤(18:05 ET) 다음 거래일용으로 고른다 → ET 당일 문서만 받으면 한국 낮(00:00 ET~) 내내 카드 0.
  //   선별 시각(at)이 72시간 안(주말 포함)이면 쓴다. 항목 만기(expiresAt)와 상대 날짜 교정(copy.ts)은 그대로.
  const at = typeof view.at === 'number' ? view.at : NaN;
  if (view.off || !Number.isFinite(at) || now.getTime() - at > GATE_VALUE_MAX_AGE_MS || at - now.getTime() > 5 * 60_000 || !Array.isArray(view.items)) return null;
  // 선별 순서 안에서 감마·대형 옵션 거래를 우선한다. FINRA 항목은 기준일·출처를 함께 싣는 원래 카드에 둔다.
  const candidates = view.items.filter(p => p?.ai === true && typeof p.why === 'string' && p.why.trim()
    && typeof p.ticker === 'string' && p.ticker.trim() && p.kind !== 'darkpool' && p.kind !== 'econ'
    && (p.expiresAt == null || p.expiresAt > now.getTime()));
  const pick = candidates.find(p => p.kind === 'gamma' || p.kind === 'whale') ?? candidates[0];
  return pick ? { locale, ticker: pick.ticker.trim(), why: pick.why.trim(), expiresAt: pick.expiresAt } : null;
}

// 방금 탭한 알림의 종목. 앱이 꺼져 있다 열리면 관문 판정이 화면 이동보다 먼저 시작해 주소로는 알 수 없다(1/1).
const PUSH_FOCUS_MS = 20_000;
let pushTap: { path: string; t: string | null; at: number } | null = null;
const recentTap = (now: number) => pushTap && now >= pushTap.at && now - pushTap.at < PUSH_FOCUS_MS ? pushTap : null;
export function notePushFocus(target: string, now = Date.now()): void {
  const url = new URL(target, 'https://local.invalid');
  pushTap = { path: url.pathname, t: openedTicker(url), at: now };
}
/** 방금 탭한 알림이 여는 화면 — 관문이 비켜 가는 화면(성적표)으로 가는 중이면 관문을 띄우지 않는다. 도착하면 지운다 */
export const pushTapPath = (now = Date.now()): string | null => recentTap(now)?.path ?? null;
export const clearPushTap = (): void => { pushTap = null; };
/** 관문 카드가 이어 갈 종목 — 지금 화면이 먼저, 아직 이동 전이면 방금 탭한 알림 */
export function gateFocus(now = Date.now()): string | null {
  return openedTicker() ?? recentTap(now)?.t ?? null;
}

/** 지금 연 종목 화면의 종목 — 그 종목을 보려다 만난 관문에 다른 종목 이야기가 나오지 않게(1/1) */
export function openedTicker(loc: { pathname: string; search: string } | undefined = typeof window === 'undefined' ? undefined : window.location): string | null {
  // 종목 화면은 t, 주간 실적 알림으로 연 실적 화면은 f(알림 제목 맨 앞 종목)
  const key = /\/app-view\/(cmd|earnings)\/?$/.exec(loc?.pathname ?? '')?.[1];
  if (!loc || !key) return null;
  const t = new URLSearchParams(loc.search).get(key === 'cmd' ? 't' : 'f')?.trim().toUpperCase() ?? '';
  return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(t) ? t : null;
}

/** 자격·가격 조회와 병렬로 시작한다. 읽기 오류·지연은 관문 판정과 독립이다. */
export async function readGateValue(locale: string, ask = false, myTickers: readonly string[] = [], sample?: string | null, preferMine = false, focus?: string | null): Promise<GateValue | null> {
  const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
  try {
    // ★12/10 고른 종목(이 기기 관심 종목, 최대 10)을 함께 보낸다 — 21일 안 실적이 있으면 서버가 «내 종목 다음 사건» 카드로 답한다
    // 담은 종목이 없으면 지금 보려던 종목(focus)을 내 종목 자리에 쓴다
    const mine = (myTickers.length || !preferMine || ask || sample || !focus ? myTickers.slice(0, 10) : [focus]).join(',');
    const preference = mine && preferMine && !ask && !sample ? '&preferMine=1' : '';
    const response = await fetchResponseWithDeadline(`/api/today-picks?loc=${loc}&gateValue=1${ask ? '&ask=1' : ''}${mine ? `&t=${encodeURIComponent(mine)}` : ''}${sample ? `&sample=${encodeURIComponent(sample)}` : ''}${preference}${preference && focus ? `&focus=${encodeURIComponent(focus)}` : ''}`, 2500, { cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    const card = data?.card;
    if (card?.locale !== loc || typeof card.ticker !== 'string' || !card.ticker.trim()
      || typeof card.why !== 'string' || !card.why.trim()) return null;
    return { locale: card.locale, ticker: card.ticker, why: card.why,
      ...(card.expiresAt ? { expiresAt: card.expiresAt } : {}),
      ...(GATE_CARD_KINDS.includes(card.kind) ? { kind: card.kind as GateCardKind } : {}),
      ...(validReceipt(card.receipt) ? { receipt: card.receipt } : {}) };
  } catch { return null; }
}
