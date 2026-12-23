// ============================================================================
// «내 종목» AI 한 줄 — 클라이언트·서버 공용 순수 모듈 (2026-10-12, 대표 승인 «② 내 종목 AI 한 줄»)
// ----------------------------------------------------------------------------
// 종목마다 한 줄: «Max Pain $215 위 6.6% · Call Wall $250까지 8.8% · 장외 비중 43.8%».
//   · 글은 종목 단위로 서버가 한 번 만들고(3개 언어 한 호출) 모든 사용자가 같이 읽는다(lib/ai/watchlistLine · services/watchlistAiLineService).
//   · 가격에 따라 움직이는 숫자(레벨까지 거리 %)는 AI 가 쓰지 않는다 — 자리표({MP}·{CW}·{PF}·{GF})로 두고 화면이 «지금 가격»으로 채운다.
//     그래서 같은 행의 지도·가격과 숫자가 어긋나지 않는다.
//   · 글은 «그 글을 쓸 때의 지형»(체인 날짜·레벨 네 값·가격이 각 레벨의 위/아래)에 묶인다. 화면의 지형이 그와 다르면
//     (새 체인·레벨 변경·가격이 레벨을 건넘) 그 글을 그리지 않고 서버에 «다시 써 달라»고 알린다(aiLineState 'stale').
// 지어내지 않는다: 이 파일은 글을 만들지 않는다. 숫자를 채우는 것은 «화면이 이미 가진 가격·레벨»뿐이다.
// ============================================================================
import { GAMMA_MODEL_VERSION, gammaRegimeFromNet, type GammaRegime } from '@/lib/gammaModel';
import { formatLevelPrice } from '@/lib/optionLevelGate';

export type AiLevelKey = 'mp' | 'cw' | 'pf' | 'gf';
export const AI_LEVEL_KEYS: readonly AiLevelKey[] = ['mp', 'cw', 'pf', 'gf'];
export const AI_PLACEHOLDER: Record<AiLevelKey, string> = { mp: '{MP}', cw: '{CW}', pf: '{PF}', gf: '{GF}' };
/** 위(a) · 아래(b) · 레벨 위(at — 가격이 레벨에서 AT_BAND_PCT 안) */
export type AiSide = 'a' | 'b' | 'at';
/** 이 안이면 «레벨 위에 있다»로 본다 — 0.1% (NVDA $230 이면 23센트) */
export const AI_AT_BAND_PCT = 0.1;

export type AiLineLevels = Record<AiLevelKey, number | null>;
export type AiLineLocale = 'ko' | 'en' | 'ja';

/** 서버가 클라이언트에 주는 한 칸(언어 하나) */
export interface AiLineEntry {
  /** 자리표가 든 글 */
  text: string;
  /** 검사를 통과한 의미 해석. 없으면 줄 생략. */
  insight?: string;
  /** 해석의 유효 기한(epoch ms) — 근거 속 가장 이른 예정 시각. 화면은 이 시각부터 해석 줄을 그리지 않는다(15분 캐시 안에서도). */
  insightUntil?: number;
  /** 이 글을 쓴 옵션 체인 날짜(levelsChainDate, YYYY-MM-DD) */
  chain: string;
  gammaRegime?: GammaRegime;
  modelVersion?: number;
  /** 이 글을 쓴 레벨 네 값 */
  lv: AiLineLevels;
  /** 이 글을 쓴 가격이 각 레벨의 어느 쪽이었나(값이 있는 레벨만) */
  sides: Partial<Record<AiLevelKey, AiSide>>;
  /** 만든 시각(ms) */
  at: number;
}

const pos = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);

/** 가격이 레벨의 어느 쪽인가 — 둘 중 하나라도 없으면 null */
export function sideOf(price: number | null | undefined, level: number | null | undefined): AiSide | null {
  const p = pos(price), l = pos(level);
  if (p == null || l == null) return null;
  if ((Math.abs(p - l) / p) * 100 < AI_AT_BAND_PCT) return 'at';
  return p > l ? 'a' : 'b';
}

/** 가격에서 레벨까지 거리(%, 부호 없음) — 분모는 가격(maxPainDist 와 같은 규칙: (레벨 − 가격) ÷ 가격) */
export function distPct(price: number, level: number): number {
  return (Math.abs(level - price) / price) * 100;
}

/** 거리 % 글자 — 소수 한 자리 */
export function fmtDistPct(x: number): string {
  return `${x.toFixed(1)}%`;
}

export interface AiLineRow {
  netGex?: number | null;
  /** 화면 가격(지도와 같은 값 — LevelsVerdict.S) */
  price: number | null | undefined;
  maxPain: number | null | undefined;
  callWall: number | null | undefined;
  putFloor: number | null | undefined;
  gammaFlipLevel: number | null | undefined;
  chainDate: string | null | undefined;
}

const sameLevel = (a: number | null | undefined, b: number | null | undefined): boolean => {
  const x = pos(a), y = pos(b);
  if (x == null || y == null) return x == null && y == null;
  return Math.abs(x - y) < 1e-6;
};

const rowLevels = (row: AiLineRow): AiLineLevels => ({ mp: pos(row.maxPain), cw: pos(row.callWall), pf: pos(row.putFloor), gf: pos(row.gammaFlipLevel) });

/** 지금 가격에서 각 레벨의 쪽 — 서버(글을 쓸 때)와 화면(읽을 때)이 같은 함수 */
export function sidesFor(price: number | null | undefined, lv: AiLineLevels): Partial<Record<AiLevelKey, AiSide>> {
  const out: Partial<Record<AiLevelKey, AiSide>> = {};
  for (const k of AI_LEVEL_KEYS) {
    const s = sideOf(price, lv[k]);
    if (s) out[k] = s;
  }
  return out;
}

/**
 * 이 글을 지금 그려도 되나.
 *   'ok'    체인 날짜·레벨 네 값·가격의 쪽이 글을 쓸 때와 같다
 *   'stale' 글은 있는데 지형이 바뀌었다 — 그리지 않고 서버에 다시 써 달라고 알린다
 *   'none'  글이 없다·가격이 없다·체인 날짜를 모른다
 */
export function aiLineState(entry: AiLineEntry | null | undefined, row: AiLineRow): 'ok' | 'stale' | 'none' {
  if (!entry || typeof entry.text !== 'string' || !entry.text) return 'none';
  const p = pos(row.price);
  if (p == null || !row.chainDate) return 'none';
  if ((entry.gammaRegime || row.netGex != null) && entry.modelVersion !== GAMMA_MODEL_VERSION) return 'stale';
  if (entry.gammaRegime && entry.gammaRegime !== gammaRegimeFromNet(row.netGex)) return 'stale';
  if (entry.chain !== row.chainDate) return 'stale';
  const lv = rowLevels(row);
  for (const k of AI_LEVEL_KEYS) if (!sameLevel(entry.lv?.[k], lv[k])) return 'stale';
  const now = sidesFor(p, lv);
  for (const k of AI_LEVEL_KEYS) if ((entry.sides?.[k] ?? null) !== (now[k] ?? null)) return 'stale';
  return 'ok';
}

const PLACEHOLDER_RE = /\{(MP|CW|PF|GF)\}/g;
const KEY_OF: Record<string, AiLevelKey> = { MP: 'mp', CW: 'cw', PF: 'pf', GF: 'gf' };

/**
 * 그릴 글 — 상태가 'ok' 일 때만, 자리표를 «지금 가격» 기준 거리로 채운다. 채울 수 없는 자리표가 있거나 모르는 중괄호가 남으면 null.
 */
export function fillAiLine(entry: AiLineEntry | null | undefined, row: AiLineRow): string | null {
  if (aiLineState(entry, row) !== 'ok') return null;
  const p = pos(row.price)!;
  const lv = rowLevels(row);
  let bad = false;
  const out = entry!.text.replace(PLACEHOLDER_RE, (_m, code: string) => {
    const l = lv[KEY_OF[code]];
    if (l == null) { bad = true; return ''; }
    return fmtDistPct(distPct(p, l));
  });
  if (bad || /[{}]/.test(out)) return null;
  return out;
}

/** 지금 그릴 해석 — 기한(insightUntil)이 지났으면 null. */
export function liveInsight(e: Pick<AiLineEntry, 'insight' | 'insightUntil'> | null | undefined, nowMs: number = Date.now()): string | null {
  if (!e?.insight) return null;
  if (typeof e.insightUntil === 'number' && nowMs >= e.insightUntil) return null;
  return e.insight;
}

/** 사용자 응답에는 현재 세션 문장만 싣고, 근거 자료와 탈락 사유는 관리자에게만 준다. */
export interface WatchlistWhyLine {
  /** 공개 페이지에 인용 근거가 있는 글만 공유 가능 */
  shareUntil?: number;
  why: string;
  next: string | null;
  until: number;
  session: 'pre' | 'reg' | 'post' | 'closed';
  change: number;
}

/** 이 글을 지금 이 행에 써도 되나 — 기한·세션·방향이 맞고, 움직임이 아직 남아 있을 때만. 마감 글은 다음 프리마켓 전까지 맞는 말이다. */
export function whyFits(w: WatchlistWhyLine | undefined, session: string | null | undefined, changePct: number | null | undefined, now = Date.now()): w is WatchlistWhyLine {
  return !!w && w.until > now && changePct != null && Math.abs(changePct) >= 0.5 && Math.sign(changePct) === Math.sign(w.change) &&
    (w.session === 'closed' ? session !== 'pre' && session !== 'reg' : session === w.session);
}

const LV_NAME: Record<AiLevelKey, string> = { mp: 'Max Pain', cw: 'Call Wall', pf: 'Put Floor', gf: 'Gamma Flip' };

/**
 * 저장된 글이 «지금 지형»과 맞지 않을 때(가격이 레벨을 건넜다·새 체인·아직 글이 없다) 화면이 바로 그리는 사실 줄
 * (12/4 대표 «내 종목 AI 분석이 나오는 것과 안 나오는 것이 있다»).
 *   · 서버 칩 조각(lib/ai/watchlistV3.chipFragments)과 같은 문구·같은 순서(가까운 레벨부터) — 가까운 둘만, 거리 %는 지금 가격으로.
 *   · 지어내는 말 없음: 지금 화면 가격과 지도 레벨에서만 만든다. 서버가 새 글을 쓰면(reportStale) 다음 읽기부터 그 글로 바뀐다.
 *   · 해석 줄(insight)은 붙이지 않는다 — 해석은 그 글을 쓸 때의 지형에 묶여 있다.
 */
export function localChipLine(row: AiLineRow, loc: AiLineLocale, max = 2): string | null {
  const p = pos(row.price);
  if (p == null || !row.chainDate) return null;
  const lv = rowLevels(row);
  const order = AI_LEVEL_KEYS.filter((k) => lv[k] != null).sort((a, b) => distPct(p, lv[a]!) - distPct(p, lv[b]!));
  if (!order.length) return null;
  const parts: string[] = [];
  for (const k of order.slice(0, max)) {
    const l = lv[k]!;
    const s = sideOf(p, l)!;
    const name = LV_NAME[k];
    const lvl = '$' + formatLevelPrice(l);
    const d = fmtDistPct(distPct(p, l));
    if (s === 'at') { parts.push(loc === 'ko' ? `${name} ${lvl} 부근` : loc === 'ja' ? `${name} ${lvl}付近` : `at ${name} ${lvl}`); continue; }
    const up = s === 'a';
    const regime = gammaRegimeFromNet(row.netGex);
    const zone = k === 'gf' && regime !== 'unknown'
      ? (loc === 'ko' ? (regime === 'long' ? ', 양(+) 감마 구간' : ', 음(−) 감마 구간') : loc === 'ja' ? (regime === 'long' ? '、正ガンマ圏' : '、負ガンマ圏') : (regime === 'long' ? ', positive gamma zone' : ', negative gamma zone'))
      : '';
    if (loc === 'ko') parts.push(`${name} ${lvl}${k === 'cw' && !up ? '까지' : up ? ' 위' : ' 아래'} ${d}${zone}`);
    else if (loc === 'ja') parts.push(`${name} ${lvl}${k === 'cw' && !up ? `まで${d}` : `の${d}${up ? '上' : '下'}`}${zone}`);
    else parts.push(`${d} ${up ? 'above' : 'below'} ${name} ${lvl}${zone}`);
  }
  return parts.join(' · ');
}

/** 그릴 줄 — 저장된 글이 지금 지형에 맞으면 그 글, 아니면 지금 가격으로 만든 사실 줄. 둘 다 안 되면 null. */
export function aiLineOrLocal(entry: AiLineEntry | null | undefined, row: AiLineRow, loc: AiLineLocale): { text: string; local: boolean } | null {
  const t = fillAiLine(entry, row);
  if (t) return { text: t, local: false };
  const l = localChipLine(row, loc);
  return l ? { text: l, local: true } : null;
}
