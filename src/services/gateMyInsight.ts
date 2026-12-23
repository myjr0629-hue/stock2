// ============================================================================
// 관문 머리 카드 «내 종목 AI 해석» (2026-12-22)
// ----------------------------------------------------------------------------
//   30일 판독: 본인 종목 카드 버튼률 42%(16/38) vs 일반 종목 카드 10%(23/221).
//   그런데 45일 안 실적이 없는 종목(MU·AVGO·COIN·MSTR·IONQ·QQQ…)을 가진 사람에게는 남의 종목 카드가 나갔다.
//   → 실적 카드가 없으면 «내 종목» 화면이 이미 쓰는 저장된 해석(wlai)을 본인 종목으로 싣는다. 새 문구·새 프롬프트 없음.
//   출구 검사·세션 기한은 entryOf 가 그대로 본다. 여기서는 가격이 레벨을 건넜을 위험만 더 막는다(화면과 달리 현재가가 없다).
// ============================================================================
import type { GateValue } from '@/lib/app/gateValue';
import type { Loc } from '@/lib/todayPicks/types';
import { AI_LEVEL_KEYS } from '@/lib/app/watchlistAiLine';
import { lineWidthEm } from '@/lib/ai/watchlistLine';
import { formatLevelPrice } from '@/lib/optionLevelGate';
import { entryOf, readLines, type StoredLine } from '@/services/watchlistAiLineService';
import type { LastClose, PublicMove } from '@/services/watchlistMovePublic';

const FRESH_MS = 15 * 60_000;       // «내 종목» 화면의 확인 주기와 같다
const MAX_AGE_MS = 7 * 3600_000;    // 정규장 하나 길이. 장이 닫힌 동안 쓴 글은 세션 기한(entryOf)만 본다
const SAFE_DISTANCE = 0.05;         // 15분이 지난 글은 글 속 레벨이 가격에서 5% 넘게 떨어져 있을 때만

/** 이 글을 쓴 뒤 가격이 글 속 레벨을 건넜을 위험이 작은가 */
export function levelsStillHold(s: Pick<StoredLine, 'at' | 'spot' | 'lv' | 'facts'>, insight: string, now: number): boolean {
  const age = now - s.at;
  if (!Number.isFinite(age) || age < -60_000 || (age > MAX_AGE_MS && s.facts?.quote?.session !== 'closed')) return false;
  if (age <= FRESH_MS) return true;
  if (!(s.spot > 0)) return false;
  return AI_LEVEL_KEYS.every(k => {
    const level = s.lv?.[k];
    // 감마 구간을 말하는 글은 Gamma Flip 을 적지 않아도 그 레벨을 건너면 거짓이 된다
    const used = level && (insight.includes(formatLevelPrice(level)) || (k === 'gf' && /감마|ガンマ|gamma/i.test(insight)));
    if (!level || !used) return true;
    return Math.abs(level - s.spot) / s.spot > SAFE_DISTANCE;
  });
}

/** 카드가 종목 이름을 앞에 따로 굵게 쓴다 — 글 맨 앞의 같은 이름만 뗀다 */
export function withoutTicker(insight: string, ticker: string): string {
  const text = insight.trim();
  // «AMD는»·«AMDは»에서 이름만 떼면 조사가 남아 말이 깨진다 — 이름 뒤가 띄어쓰기·부호일 때만 뗀다
  if (!text.startsWith(ticker) || /[\p{L}\p{N}.\-]/u.test(text.charAt(ticker.length))) return text;
  return text.slice(ticker.length).replace(/^[\s:,、·]+/, '');
}

// 카드 글은 두 줄(270px)로 고정이라 넘치면 «…»로 잘린다. 12/22 실측 16종목: 한국어 62자까지 두 줄, 영어는 약 82자까지.
const EN_TWO_LINES = 82;
const JA_TWO_LINES_EM = 37;    // 글 폭(em) — 앞에 붙는 종목 이름 몫을 뺀 값

/** 두 줄을 넘으면 마지막 절(«, the next test is …»·«、次の節目は…»)만 떼어 온전한 문장으로 끝낸다. 그래도 넘치거나 남는 말이 없으면 쓰지 않는다 */
export function fitTwoLines(why: string, loc: Loc): string | null {
  const fits = (s: string) => loc === 'en' ? s.length <= EN_TWO_LINES : loc === 'ja' ? lineWidthEm(s) <= JA_TWO_LINES_EM : true;
  if (fits(why)) return why;
  const cut = why.lastIndexOf(loc === 'ja' ? '、' : ', ');
  const head = why.slice(0, Math.max(cut, 0));
  return head.length >= 12 && fits(head) ? head : null;
}

export function selectMyInsightCard(lines: Record<string, StoredLine | null>, tickers: readonly string[], loc: Loc, now = Date.now()): GateValue | null {
  for (const ticker of tickers) {
    const stored = lines[ticker];
    const entry = entryOf(stored, loc, now);
    if (!stored || !entry?.insight || !levelsStillHold(stored, entry.insight, now)) continue;
    const why = fitTwoLines(withoutTicker(entry.insight, ticker), loc);
    if (!why) continue;
    return { locale: loc, ticker, why, kind: 'mineai', expiresAt: Math.min(entry.insightUntil ?? Infinity, now + FRESH_MS) };
  }
  return null;
}

// 움직인 이유는 세 줄까지 쓴다(270px·12.5px). 종목 이름 몫과 줄 끝 빈칸을 뺀 폭 — 두 줄 제한에서는 쉬운 이유가 빠지고 옵션 용어가 대신 나갔다.
const MOVE_EM = { ko: 60, ja: 57 } as const;
const EN_MOVE_MAX = 105;
const EN_MOVED = /\b(?:fell|rose|dropped|sank|slid|slipped|tumbled|plunged|declined|climbed|gained|jumped|surged|rallied|soared|advanced|rebounded|moved)\b/;
const FINISH: Record<'ko' | 'ja', [RegExp, string]> = {
  ko: [/(하락했|상승했|급락했|급등했|반등했|내렸|올랐|떨어졌)(?:고|으며)$/, '습니다.'],
  ja: [/((?:下落|上昇|急落|急騰|続落|続伸|反落|反発)し)$/, 'ました。'],
};

/** 이유 글을 카드 세 줄에 맞춘다. 앞 절만 남기면 «하락했고»·«下落し»처럼 말이 끊긴다 — 끝맺을 수 있는 말만 끝맺고 아니면 쓰지 않는다. */
export function fitMoveLine(text: string, loc: Loc, reserve = 0): string | null {
  if (loc === 'en') {
    const EN_MOVE = EN_MOVE_MAX - reserve;
    // «…a bill; Nvidia dropped with the group.» — 쌍반점 앞은 그 자체로 온전한 문장이다
    const head = text.length > EN_MOVE ? text.split('; ')[0] : text;
    if (head.length <= EN_MOVE) return head;
    // 쉼표에서 자를 때는 등락 동사까지 들어 있어야 문장이다(«Chip stocks, including Broadcom» 같은 조각 금지)
    const cut = head.slice(0, Math.max(head.lastIndexOf(', '), 0));
    return cut.length <= EN_MOVE && EN_MOVED.test(cut) ? cut : null;
  }
  const max = MOVE_EM[loc] - reserve;
  if (lineWidthEm(text) <= max) return text;
  const head = text.slice(0, Math.max(text.lastIndexOf(loc === 'ko' ? ', ' : '、'), 0));
  const [end, tail] = FINISH[loc];
  const why = end.test(head) ? head.replace(end, '$1') + tail : null;
  return why && lineWidthEm(why) <= max ? why : null;
}

/** 본인 종목이 오늘 움직인 이유 — 확인된 글이 있으면 레벨 해석보다 먼저. 카드 글은 세 줄에 맞는 만큼만(넘치면 첫 절). */
export function selectMyMoveCard(moves: Record<string, PublicMove>, tickers: readonly string[], loc: Loc, now = Date.now()): GateValue | null {
  for (const ticker of tickers) {
    const m = moves[ticker];
    const why = m && m.until > now ? fitMoveLine(withoutTicker(m.text[loc], ticker), loc) : null;
    if (why) return { locale: loc, ticker, why, kind: 'mineai', expiresAt: Math.min(m.until, now + FRESH_MS) };
  }
  return null;
}

const WEEKDAY = { ko: '일월화수목금토', ja: '日月火水木金土' } as const;
/** «12/22(화) »·«Dec 22: »·«12/22(火) » — 지난 장 이야기임을 글 앞에 밝힌다 */
export function closeDateLead(date: string, loc: Loc): string {
  const d = new Date(date + 'T12:00:00Z');
  if (loc === 'en') return `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}: `;
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAY[loc][d.getUTCDay()]}) `;
}

/** 새 장이 열렸지만 오늘 이유가 아직 없는 동안 — 직전 정규장의 확인된 이유를 날짜와 함께. 레벨 해석(옵션 용어)보다 먼저 쓴다. */
export function selectLastCloseCard(last: LastClose | null, tickers: readonly string[] | null, loc: Loc, now = Date.now()): GateValue | null {
  if (!last || now >= last.until) return null;
  const lead = closeDateLead(last.date, loc);
  const order = tickers ?? Object.keys(last.moves).sort((a, b) => Math.abs(last.moves[b].change) - Math.abs(last.moves[a].change));
  for (const ticker of order) {
    const m = last.moves[ticker];
    const why = m ? fitMoveLine(m.text[loc].trim(), loc, loc === 'en' ? lead.length : Math.ceil(lineWidthEm(lead))) : null;
    if (why) return { locale: loc, ticker, why: lead + why, kind: tickers ? 'mineai' : 'whypop', expiresAt: Math.min(last.until, now + FRESH_MS) };
  }
  return null;
}

/** 내 종목 카드가 없을 때 — 인기 종목 중 가장 크게 움직인 것의 확인된 이유. 옵션 용어 카드보다 누구나 읽을 수 있다. */
export function selectPopularMoveCard(moves: Record<string, PublicMove>, loc: Loc, now = Date.now()): GateValue | null {
  const order = Object.values(moves).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).map(m => m.ticker);
  const card = selectMyMoveCard(moves, order, loc, now);
  return card && { ...card, kind: 'whypop' };
}

/** 저장본만 읽는다(생성·공급사 호출 0). 끄기는 «내 종목» 줄과 같은 wlai:off. */
export async function readMyInsights(tickers: readonly string[]) {
  const read = await readLines([...tickers]);
  return read.off ? null : read;
}
