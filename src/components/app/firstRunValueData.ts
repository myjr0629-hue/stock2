'use client';

// ============================================================================
// 첫 실행 «가치 먼저» — 화면 쪽 데이터 (2026-10-12)
// ----------------------------------------------------------------------------
// 새 API 는 없다. 이미 운영 중인 읽기 API 만 쓴다(내 종목 목록 화면과 같은 원천 · 같은 판정):
//   가격·등락       useLiveQuotes (가격 허브 + /api/live/quotes)
//   옵션 레벨       /api/watchlist/batch?mode=price (fetchLevels — 내 종목 목록과 같은 함수)
//   AI 한 줄        /api/watchlist/ai-line (저장본만 읽는다 — 사용자 경로에서 생성을 기다리지 않는다). 내 종목 화면의 훅(useWatchlistAiLines)은 6초에 끊고 20초 뒤 한 번만 다시 묻는데,
//                   첫 실행은 이 줄이 «첫 가치»라 더 참을성 있게 읽는다(12초 · 두 번 다시 · 서버가 «만드는 중»이라 하면 3·7·14·24초 뒤 다시)
//   실적·변동폭     /api/market/earnings-calendar (행마다 implied — 앱 실적 화면과 같은 응답) — 단계가 켜지면(법적 고지 동의 순간 미리) 부른다(약 150KB) · 기본 선택도 이 행으로 정한다(2026-11-13)
//   검색            /api/tickers/search (내 종목 검색 팝업과 같은 API)
//   (끄기 스위치 읽기 /api/app/onboarding-config 는 가벼운 onboardingMode.ts — 모든 앱 화면에 실리는 오버레이가 읽는다)
// 인기 종목 칩 12개는 화면이 켜질 때 한 번에 미리 받는다 — 첫 탭에 바로 카드가 선다(요청 3개: 레벨·AI 한 줄·시세 요청).
// 어떤 요청이 실패해도 칩과 담기는 동작한다(카드는 «—»·지도 사유 한마디로 그려진다).
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuotes } from '@/hooks/useLiveQuotes';
import { fetchLevels, mergeRow, useWlNow, type LevelFields } from '@/components/app/watchlist/useWatchlistData';
import type { AiLineEntry, WatchlistWhyLine } from '@/lib/app/watchlistAiLine';
import type { WlLocale } from '@/lib/app/watchlistInsights';
import {
  ONB_POPULAR, buildValueCard, defaultEarningsPicks, imminentEarnings, firstStockWithImplied, sampleWhyCard, localPickHits, mergePickHits, type PickHit, type OnbEarnings, type ValueCard,
} from '@/lib/app/firstRunValue';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';

// ── 실적 캘린더 ───────────────────────────────────────────────────────────
const EARN_TTL_MS = 30 * 60_000;
const EARN_TIMEOUT_MS = 12_000;
// serverStale: 서버가 «마지막 정상본»(갱신 실패 폴백, 최대 48시간)을 준 것 같다 — generatedAt 이 정상 주기(6시간)의 두 배를 넘었다.
//   실적 줄은 그대로 그리되 기본 선택에는 쓰지 않는다(관문 3차 11/13 — 옛 일정으로 종목을 골라 두지 않게)
const EARN_SERVER_STALE_MS = 12 * 60 * 60_000;
let earnMem: { at: number; rows: unknown[]; genAt: number | null } | null = null;
/** 지금 시각 기준으로 서버 폴백인가(받은 순간이 아니라 «쓰는 순간»에 판정 — 관문 4차) */
const earnServerStale = (m: { genAt: number | null } | null, now = Date.now()): boolean => !!m && m.genAt != null && now - m.genAt > EARN_SERVER_STALE_MS;
let earnInflight: Promise<unknown[] | null> | null = null;

async function loadEarningsRows(maxAge = EARN_TTL_MS): Promise<unknown[] | null> {
  if (earnMem && Date.now() - earnMem.at < maxAge) return earnMem.rows;
  if (earnInflight) return earnInflight;
  earnInflight = (async () => {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = setTimeout(() => ctl?.abort(), EARN_TIMEOUT_MS);
    try {
      const r = await fetch('/api/market/earnings-calendar', { signal: ctl?.signal, ...(maxAge < EARN_TTL_MS && { cache: 'no-store' }) });
      if (!r.ok) return null;
      const j = await r.json();
      // 이 라우트는 오류도 200 {ok:true, rows:[], reason} 으로 알린다 — 빈 행은 «실적 없음»이 아니라 «못 읽음»이다
      if (!j || !Array.isArray(j.rows) || !j.rows.length) return null;
      const gen = typeof j.generatedAt === 'string' ? Date.parse(j.generatedAt) : NaN;
      earnMem = { at: Date.now(), rows: j.rows, genAt: Number.isFinite(gen) ? gen : null };
      return j.rows as unknown[];
    } catch {
      return null;
    } finally {
      clearTimeout(tid);
      earnInflight = null;
    }
  })();
  return earnInflight;
}

/** 카드는 5분 안의 원천 응답만 재사용한다. 요청 중이면 온보딩과 같은 응답을 기다린다. */
export async function savedOneStockPick(picks: readonly string[]) {
  const rows = await loadEarningsRows(5 * 60_000);
  const now = Date.now();
  if (!rows || earnServerStale(earnMem, now)) return null;
  return firstStockWithImplied(rows, picks, now);
}

// ── 옵션 레벨 ─────────────────────────────────────────────────────────────
// 한 묶음(≤30)으로 받는다 — 묶음 요청은 서버가 5~9초 걸리기도 한다(내 종목 목록과 같은 요청). 그래서 «묶음이 날아가는 중인 종목»은 다시 묻지 않고
// (화면이 다시 그려져도 · 종목을 더 골라도 같은 요청이 겹치지 않는다), 끝나면 구독한 화면에 알린다.
// 묶음이 실패하면 4초·6초 뒤 두 번까지 다시 묻고, 그래도 못 받으면 «레벨 없음»으로 정한다(뼈대가 영원히 남지 않게 — 지도 자리는 «레벨 갱신 대기» 한마디).
const LEVELS_TTL_MS = 15 * 60_000;
const levelMem = new Map<string, { at: number; lv: LevelFields | null }>();
const levelFlight = new Set<string>();
const levelSubs = new Set<() => void>();
const notifyLevels = () => levelSubs.forEach((f) => { try { f(); } catch { /* noop */ } });

function requestLevels(list: readonly string[], attempt = 0): void {
  const now = Date.now();
  const due = list.filter((t) => { const e = levelMem.get(t); return (!e || now - e.at >= LEVELS_TTL_MS) && !levelFlight.has(t); });
  if (!due.length) return;
  due.forEach((t) => levelFlight.add(t));
  const settle = (asked: string[], data: Record<string, LevelFields>) => {
    const at = Date.now();
    for (const t of asked) levelMem.set(t, { at, lv: data[t] ?? null });
    due.forEach((t) => levelFlight.delete(t));
    const missing = due.filter((t) => !asked.includes(t));
    if (missing.length) {
      // 묶음 요청은 서버 사정으로 3초~13초까지 흔들린다(운영 실측) — 두 번까지 다시 묻는다(4초 · 6초 뒤)
      if (attempt < 2) setTimeout(() => requestLevels(missing, attempt + 1), attempt === 0 ? 4_000 : 6_000);
      else for (const t of missing) levelMem.set(t, { at, lv: null });
    }
    notifyLevels();
  };
  fetchLevels(due).then(({ data, asked }) => settle(asked, data)).catch(() => settle([], {}));
}

// ── AI 한 줄 ──────────────────────────────────────────────────────────────
// 저장본만 읽는 라우트(2.5초 읽기 상한)지만 응답 본문이 느리게 오는 때가 있다(운영 실측 10/12: 2.1·2.1·13.6초). 내 종목 훅처럼 6초에 끊으면 첫 화면의 줄이 통째로 비므로
// 이 단계는 12초까지 기다리고, 실패하면 6초·12초 뒤 다시 묻는다. 서버가 «지금 만든다(pending)»고 하면 3·7·14·24초 뒤 그 종목만 다시.
const AI_TTL_MS = 15 * 60_000;
const AI_TIMEOUT_MS = 12_000;
// 서버가 «지금 만드는 중»(pending — 없는 종목 · 지형이 바뀐 글 stale 알림)이라 하면 3초·7초·14초·24초 뒤 그 종목만 다시(생성은 응답 뒤 1~3초)
const AI_FOLLOW_UPS_MS = [3_000, 7_000, 14_000, 24_000];
const AI_HINT_GAP_MS = 10 * 60_000;
const whyMem = new Map<string, WatchlistWhyLine>();       // `${loc}:${T}` → 오늘 움직인 이유(확인된 것만)
const aiMem = new Map<string, AiLineEntry | null>();     // `${loc}:${T}` → 글(없으면 null)
const aiAt = new Map<string, number>();                   // 마지막으로 «정해진» 시각
const aiFlight = new Set<string>();
const aiHinted = new Map<string, number>();
const aiSubs = new Set<() => void>();
const aiTimers = new Set<ReturnType<typeof setTimeout>>();
const later = (fn: () => void, ms: number) => { const id = setTimeout(() => { aiTimers.delete(id); fn(); }, ms); aiTimers.add(id); };
/** 가치 단계를 떠나면 «다시 묻기» 예약을 걷는다 — 화면이 없는 뒤에 요청이 나가지 않게 */
export function cancelAiFollowUps(): void { aiTimers.forEach((id) => clearTimeout(id)); aiTimers.clear(); }
const notifyAi = () => aiSubs.forEach((f) => { try { f(); } catch { /* noop */ } });
const aiKey = (loc: string, t: string) => `${loc}:${t}`;

function isAiEntry(x: any): x is AiLineEntry {
  return !!x && typeof x === 'object' && typeof x.text === 'string' && typeof x.chain === 'string' && !!x.lv && typeof x.lv === 'object' && !!x.sides && typeof x.sides === 'object';
}

async function fetchAiLines(tickers: string[], loc: WlLocale, stale: string[]): Promise<{ lines: Record<string, AiLineEntry | null>; pending: string[]; why: Record<string, WatchlistWhyLine> }> {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tid = setTimeout(() => ctl?.abort(), AI_TIMEOUT_MS);
  try {
    const q = `/api/watchlist/ai-line?t=${encodeURIComponent(tickers.join(','))}&loc=${loc}${stale.length ? `&stale=${encodeURIComponent(stale.join(','))}` : ''}`;
    const r = await fetch(q, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const src = j && typeof j.lines === 'object' && j.lines ? j.lines : {};
    const lines: Record<string, AiLineEntry | null> = {};
    for (const t of tickers) lines[t] = isAiEntry(src[t]) ? src[t] : null;
    const why: Record<string, WatchlistWhyLine> = {};
    for (const t of tickers) { const w = j?.why?.[t]; if (w && typeof w.why === 'string' && Number.isFinite(w.until) && Number.isFinite(w.change)) why[t] = w; }
    return { lines, why, pending: Array.isArray(j?.pending) ? j.pending.filter((x: unknown): x is string => typeof x === 'string') : [] };
  } finally {
    clearTimeout(tid);
  }
}

function requestAi(list: readonly string[], loc: WlLocale, opts: { force?: boolean; stale?: string[]; attempt?: number } = {}): void {
  const now = Date.now();
  const attempt = opts.attempt ?? 0;
  const due = list.filter((t) => { const k = aiKey(loc, t); const at = aiAt.get(k); return !aiFlight.has(k) && (opts.force || at === undefined || now - at >= AI_TTL_MS); });
  if (!due.length) return;
  due.forEach((t) => aiFlight.add(aiKey(loc, t)));
  fetchAiLines(due, loc, opts.stale ?? [])
    .then(({ lines, pending, why }) => {
      const at = Date.now();
      for (const t of due) { const k = aiKey(loc, t); aiMem.set(k, lines[t] ?? null); if (why[t]) whyMem.set(k, why[t]); else whyMem.delete(k); aiAt.set(k, at); aiFlight.delete(k); }
      notifyAi();
      const want = pending.filter((t) => due.includes(t));
      if (want.length && attempt < AI_FOLLOW_UPS_MS.length) later(() => requestAi(want, loc, { force: true, attempt: attempt + 1 }), AI_FOLLOW_UPS_MS[attempt]);
    })
    .catch(() => {
      due.forEach((t) => aiFlight.delete(aiKey(loc, t)));
      if (attempt < 2) { later(() => requestAi(due, loc, { force: true, attempt: attempt + 1 }), 6_000 * (attempt + 1)); return; }
      // 끝내 못 읽었다 — «줄 없음»으로 정한다(칩·담기·지도는 그대로) · 이미 받은 글은 남긴다
      const at = Date.now();
      for (const t of due) { const k = aiKey(loc, t); if (!aiMem.has(k)) aiMem.set(k, null); aiAt.set(k, at); }
      notifyAi();
    });
}

/** 글이 «지금 지형»과 달라 그리지 않은 종목 — 서버에 다시 써 달라고 알린다(종목당 10분에 한 번 · 내 종목 목록과 같은 규칙) */
function reportAiStale(tickers: string[], loc: WlLocale): void {
  const now = Date.now();
  const due = tickers.filter((t) => now - (aiHinted.get(aiKey(loc, t)) ?? 0) >= AI_HINT_GAP_MS);
  if (!due.length) return;
  due.forEach((t) => aiHinted.set(aiKey(loc, t), now));
  requestAi(due.sort(), loc, { force: true, stale: due });
}

// ── 가치 단계 데이터 ──────────────────────────────────────────────────────
export interface ValueData {
  /** 고른 종목마다 카드(고른 순서) */
  cards: ValueCard[];
  /** 이 종목의 가격이 정해졌나(«—» 포함) · 옵션 레벨이 정해졌나(없음 포함) — 카드 뼈대를 각각 접는 기준(가격은 레벨보다 먼저 온다) */
  priceReady: (t: string) => boolean;
  levelsReady: (t: string) => boolean;
  /** 이 종목의 실적 임박 정보(없으면 null) · earningsDone: 실적 캘린더 요청이 끝났다(실패 포함) */
  earnings: (t: string) => OnbEarnings | null;
  earningsDone: boolean;
  /** 기본 선택(실적 임박 인기 종목 ≤3, 2026-11-13) — null = 실적 캘린더를 아직 받는 중 · [] = 없음/못 읽음(예전처럼 빈 채 시작) */
  defaultPicks: string[] | null;
  /** 빈 선택 자리의 예시(오늘 가장 크게 움직인 인기 종목 · 확인된 이유) — 없으면 null */
  sample: ValueCard | null;
}

export function useValueData(picks: readonly string[], loc: WlLocale, active: boolean): ValueData {
  // 미리 받을 종목 = 인기 12 + 지금 고른 것(검색으로 고른 종목 포함)
  const list = useMemo(() => [...new Set<string>([...ONB_POPULAR, ...picks])], [picks]);
  const live = useLiveQuotes(active ? list : []);

  // 레벨 — 모듈 캐시에 쌓이고, 끝나면 이 화면을 다시 그린다
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const bump = () => setTick((x) => x + 1);
    levelSubs.add(bump);
    requestLevels(list);
    return () => { levelSubs.delete(bump); };
  }, [active, list]);

  // 실적 — 단계가 켜지면 바로(2026-11-13: 기본 선택을 실적 캘린더로 정하므로. 그 전엔 첫 종목을 고른 뒤에만 불렀다).
  // 법적 고지의 동의 체크 순간 ValuePrefetch 가 먼저 받아 모듈 캐시(earnMem)에 둔다 — 가치 단계가 뜰 땐 대개 이미 있다.
  // 캐시는 30분 안의 것만 바로 쓴다 — 법적 고지에서 오래 머문 뒤 들어오면 다시 받는다(관문 지적 11/13: 옛 일정으로 기본 선택 방지). 다시 받기가 실패하면 옛 행으로라도 그린다.
  const earnFresh = () => !!earnMem && Date.now() - earnMem.at < EARN_TTL_MS;
  const [earnRows, setEarnRows] = useState<unknown[] | null>(() => (earnFresh() ? earnMem!.rows : null));
  const [earnDone, setEarnDone] = useState(earnFresh);
  const [earnRetry, setEarnRetry] = useState(0);
  // 옛 행으로 그리는 중(다시 받기 실패로 30분 넘은 캐시 · 또는 서버의 갱신 실패 폴백) — 실적 줄은 그려도 기본 선택은 하지 않는다(관문 2·3차 11/13)
  const [earnStale, setEarnStale] = useState(false);
  const wantEarn = active;
  useEffect(() => {
    if (!wantEarn || earnDone) return;
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void loadEarningsRows().then((rows) => {
      if (dead) return;
      if (rows) { setEarnRows(rows); setEarnDone(true); return; }
      // 못 읽었다 — 4초 뒤 한 번만 다시(124KB 응답이 느릴 때가 있다). 그래도 못 읽으면 실적 줄 없이 간다(칩·지도·AI 줄은 그대로)
      if (earnRetry < 1) timer = setTimeout(() => { if (!dead) setEarnRetry(1); }, 4_000);
      else { if (earnMem) { setEarnRows(earnMem.rows); setEarnStale(true); } setEarnDone(true); }
    });
    return () => { dead = true; if (timer) clearTimeout(timer); };
  }, [wantEarn, earnDone, earnRetry]);

  // AI 한 줄 — 모듈 캐시에 쌓이고, 끝나면 이 화면을 다시 그린다
  const [aiTick, setAiTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const bump = () => setAiTick((x) => x + 1);
    aiSubs.add(bump);
    requestAi(list, loc);
    return () => { aiSubs.delete(bump); };
  }, [active, list, loc]);

  // 카드 — 내 종목 목록 행과 같은 판정(buildValueCard). «지금»은 분 단위 공용 시계(useWlNow).
  // 칩 12개 전부의 카드를 만들어 «지형이 바뀐 글»을 찾는다 — 고른 종목만이 아니라(아래 reportAiStale) 다음 사람을 위해서도
  const now = useWlNow();
  const all = useMemo(() => {
    const m = new Map<string, ValueCard>();
    if (!now) return m;
    for (const t of list) {
      const rt = mergeRow(live.quotes[t], levelMem.get(t)?.lv, live.settled(t));
      m.set(t, buildValueCard(t, rt, aiMem.get(aiKey(loc, t)) ?? null, loc, now, whyMem.get(aiKey(loc, t))));
    }
    return m;
  }, [list, live.quotes, live.settled, loc, now, tick, aiTick]);   // eslint-disable-line react-hooks/exhaustive-deps -- tick·aiTick: 모듈 캐시(levelMem·aiMem)가 바뀌었다는 표식
  const cards = useMemo(() => picks.map((t) => all.get(t)).filter((c): c is ValueCard => !!c), [picks, all]);

  // 글이 있는데 지형이 바뀌었다(EOD 체인이 넘어간 아침 · 가격이 레벨을 건넘) → 서버에 다시 써 달라고(종목당 10분에 한 번 — 내 종목 목록과 같은 규칙)
  const staleKey = [...all.values()].filter((c) => c.aiStale).map((c) => c.t).sort().join(',');
  useEffect(() => { if (staleKey) reportAiStale(staleKey.split(','), loc); }, [staleKey, loc]);

  const priceReady = (t: string) => live.settled(t);
  const levelsReady = (t: string) => levelMem.has(t);
  const earnings = useCallback((t: string) => (earnRows ? imminentEarnings(earnRows, t, Date.now()) : null), [earnRows]);

  // 기본 선택 — 캘린더 행이 정해지는 순간 한 번 계산(못 읽었거나 옛 행뿐이면 [] → 예전 동작)
  const defaultPicks = useMemo(() => (earnRows && !earnStale && !earnServerStale(earnMem) ? defaultEarningsPicks(earnRows, Date.now()) : earnDone ? [] : null), [earnRows, earnDone, earnStale]);

  const sampleT = useRef<string | null>(null);
  const sample = useMemo(() => sampleWhyCard(ONB_POPULAR.flatMap((t) => all.get(t) ?? []), sampleT.current), [all]);
  useEffect(() => { sampleT.current = sample?.t ?? null; }, [sample]);

  return { cards, priceReady, levelsReady, earnings, earningsDone: earnDone, defaultPicks, sample };
}

// ── 종목 검색 ─────────────────────────────────────────────────────────────
export type SearchHit = PickHit;
export type SearchState = { q: string; hits: SearchHit[]; failed: boolean } | null;

/** 정확히 일치하는 종목은 즉시, 나머지는 기존 검색 결과로 보완한다. */
export function useTickerSearch(query: string, enabled: boolean): SearchState {
  const [res, setRes] = useState<SearchState>(null);
  const q = query.trim();
  const local = useMemo(() => enabled ? localPickHits(q) : [], [enabled, q]);
  const immediate = useMemo(() => local.length ? { q, hits: local, failed: false } : null, [q, local]);
  useEffect(() => {
    setRes(null);
    if (!enabled || !q) return;
    let dead = false;
    const ctl = new AbortController();
    const id = window.setTimeout(async () => {
      let next: NonNullable<SearchState>;
      try {
        const r = await fetchResponseWithDeadline(`/api/tickers/search?q=${encodeURIComponent(q)}`, 6000, { signal: ctl.signal });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        const hits: SearchHit[] = [];
        if (Array.isArray(j?.results)) {
          for (const x of j.results) {
            if (x && typeof x.symbol === 'string' && x.symbol) hits.push({ symbol: x.symbol, name: typeof x.name === 'string' ? x.name : '' });
          }
        }
        next = { q, hits: mergePickHits(local, hits), failed: false };
      } catch {
        next = { q, hits: local, failed: !local.length };
      }
      if (!dead) setRes(next);
    }, 180);
    return () => { dead = true; ctl.abort(); window.clearTimeout(id); };
  }, [q, enabled, local]);
  return enabled && res?.q === q ? res : immediate;
}

// ── 알림 미리보기 — 실제 최신 모닝 푸시 본문(AI 한 줄) ─────────────────────────
export interface PushPreview { body: string | null; date: string | null }
const previewMem = new Map<string, PushPreview>();

/** /api/app/push-preview — 모닝 푸시가 실제로 쓰는 «AI 한 줄»(가드 통과본). 못 읽으면 null(화면은 옛 설명 글로 그린다) */
export function usePushPreview(loc: WlLocale, enabled: boolean): PushPreview | null {
  const [pv, setPv] = useState<PushPreview | null>(() => previewMem.get(loc) ?? null);
  useEffect(() => {
    if (!enabled || previewMem.has(loc)) return;
    let dead = false;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = setTimeout(() => ctl?.abort(), 8_000);
    void fetch(`/api/app/push-preview?loc=${loc}`, ctl ? { signal: ctl.signal } : undefined)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const m = j && typeof j === 'object' ? (j as { morning?: { body?: unknown; date?: unknown } }).morning : null;
        const v: PushPreview = { body: typeof m?.body === 'string' && m.body ? m.body : null, date: typeof m?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? m.date : null };
        previewMem.set(loc, v);
        if (!dead) setPv(v);
      })
      .catch(() => { /* 옛 설명 글로 그린다 */ })
      .finally(() => clearTimeout(tid));
    return () => { dead = true; };
  }, [loc, enabled]);
  return pv;
}
