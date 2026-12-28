// 공개 시장 히트맵(/heatmap) — 앱 히트맵과 같은 10개 테마·70종목. 등락률만 쓴다. (2026-12-26)
import { cashSessionPhaseAt, etDateOf, shownRegularSessionDate } from '../marketCalendar';
import { measuredOrNull } from '../app/intelMissing';

export type HmLoc = 'en' | 'ko' | 'ja';
export const HM_LOCALES = ['ko', 'en', 'ja'] as const;
export const HM_SECTORS = [
  { id: 'm7', en: 'Magnificent 7', ko: 'M7 빅테크', ja: 'マグニフィセント7' },
  { id: 'silicon_core', en: 'Semiconductors', ko: '반도체', ja: '半導体' },
  { id: 'cloud_fortress', en: 'Cloud software', ko: '클라우드', ja: 'クラウド' },
  { id: 'cyber_shield', en: 'Cybersecurity', ko: '사이버보안', ja: 'サイバーセキュリティ' },
  { id: 'quantum_edge', en: 'Quantum & AI', ko: '퀀텀·AI', ja: '量子・AI' },
  { id: 'physical_ai', en: 'Robotics & AI', ko: '로봇·AI', ja: 'ロボット・AI' },
  { id: 'fintech_pulse', en: 'Fintech', ko: '핀테크', ja: 'フィンテック' },
  { id: 'power_matrix', en: 'Power & energy', ko: '전력·에너지', ja: '電力・エネルギー' },
  { id: 'orbit_defense', en: 'Defense & space', ko: '방산·우주', ja: '防衛・宇宙' },
  { id: 'bio_pulse', en: 'Biotech & pharma', ko: '바이오·제약', ja: 'バイオ・製薬' },
] as const;

export type HmCell = { t: string; p: number | null };
export type HmBand = { id: string; en: string; ko: string; ja: string; cells: HmCell[]; avg: number | null };
export type HmView = { bands: HmBand[]; date: string; live: boolean; asOf: number | null; up: number; down: number; measured: number; top: HmCell | null; bottom: HmCell | null };

const LIVE_MAX_AGE = 30 * 60_000;

/** 화면이 보여 줄 정규장(date)의 값만 통과시킨다. 장중엔 오늘 장중에 계산한 값, 장이 닫힌 뒤엔 그 장이 끝난 뒤 계산한 값만 — 아니면 «—». */
function usable(computedAt: number, session: unknown, now: number): boolean {
  if (!(computedAt > 0) || computedAt > now + 60_000) return false;
  const phase = cashSessionPhaseAt(computedAt);
  if (cashSessionPhaseAt(now) === 'regular') {
    return phase === 'regular' && etDateOf(computedAt) === etDateOf(now) && now - computedAt <= LIVE_MAX_AGE && /^(reg|regular|open)$/i.test(String(session));
  }
  return phase !== 'regular' && shownRegularSessionDate(computedAt) === shownRegularSessionDate(now) && !/^(reg|regular|open)$/i.test(String(session));
}

export function buildHeatmap(payload: any, now = Date.now()): HmView {
  const date = shownRegularSessionDate(now), live = cashSessionPhaseAt(now) === 'regular';
  let asOf: number | null = null;
  const bands = HM_SECTORS.map((s): HmBand => {
    const sec = payload?.sectors?.[s.id], at = Number(sec?.meta?.computedAt) || 0;
    const cells: HmCell[] = (Array.isArray(sec?.data) ? sec.data : []).filter((q: any) => typeof q?.ticker === 'string').map((q: any) => {
      const v = usable(at, q.session, now) && (q.changePctSourceDate ?? date) === date && Number(q.price) > 0 ? measuredOrNull(q, 'changePct') : null;
      return { t: q.ticker, p: typeof v === 'number' && Number.isFinite(v) ? v : null };
    }).sort((a: HmCell, b: HmCell) => (b.p ?? -1e9) - (a.p ?? -1e9));
    const m = cells.filter((c) => c.p != null).map((c) => c.p as number);
    if (m.length) asOf = asOf == null ? at : Math.min(asOf, at);
    return { ...s, cells, avg: m.length ? m.reduce((x, y) => x + y, 0) / m.length : null };
  }).filter((b) => b.cells.length).sort((a, b) => (b.avg ?? -1e9) - (a.avg ?? -1e9));
  const all = bands.flatMap((b) => b.cells).filter((c) => c.p != null).sort((a, b) => (b.p as number) - (a.p as number));
  return { bands, date, live, asOf, measured: all.length, up: all.filter((c) => (c.p as number) > 0).length, down: all.filter((c) => (c.p as number) < 0).length, top: all[0] ?? null, bottom: all.length > 1 ? all[all.length - 1] : null };
}

/**
 * 앱이 데워 둔 저장본. 5분에 한 번만 원천을 부른다(화면·공유 그림이 같은 캐시를 쓴다).
 * ★ [12/29] 주소에 5분 구간 번호를 붙인다. revalidate 만 쓰면 한동안 방문이 없던 뒤의 첫 방문자(검색 로봇 포함)는
 *   지난 저장본을 받고, 그 값은 usable() 에서 전부 걸러져 70칸이 «—» 로 나갔다. 새 구간의 첫 요청은 새 값을 기다린다.
 */
export async function loadHeatmap(base: string, now = Date.now()): Promise<any> {
  const get = async (query: string) => {
    const r = await fetch(`${base}/api/intel/fast-all?app=1${query}`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(8000) } as RequestInit);
    return r.ok ? await r.json() : null;
  };
  try { const fresh = await get(`&w=${Math.floor(now / 300_000)}`); if (fresh) return fresh; } catch { /* 아래 예전 저장본 */ }
  try { return await get(''); } catch { return null; }
}

export const pctText = (p: number | null) => p == null ? '—' : Math.abs(p) < 0.05 ? '0.0%' : `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`;

/** 앱 히트맵과 같은 색 단계 — 흰 글자가 읽히는 농도 */
export function heatColor(p: number | null): string {
  if (p == null || Math.abs(p) < 0.05) return '#5B6470';
  if (p >= 3) return '#17663B'; if (p >= 1.5) return '#1F7A48'; if (p >= 0.5) return '#2F7D52'; if (p > 0) return '#4A7359';
  if (p > -0.5) return '#8A5A5A'; if (p > -1.5) return '#A04444'; if (p > -3) return '#B03030';
  return '#961C1C';
}

export const HM_COPY = {
  en: {
    title: 'US Stock Market Heat Map Today: 70 Stocks by Sector',
    desc: 'Today’s US stock heat map: 70 large and widely traded stocks in 10 groups, from semiconductors to biotech, with each stock’s percentage change.',
    h1: 'US stock market heat map',
    lead: 'How 70 widely followed US stocks moved, in 10 groups. The strongest group is at the top.',
    closed: (d: string) => `Regular session of ${d} (US Eastern), at the close`, live: (t: string) => `During today’s session, as of ${t} ET`, none: 'The figures are being updated. Please check back shortly.',
    sum: (u: number, d: number) => `${u} up, ${d} down`, best: 'Biggest gain', worst: 'Biggest drop', avg: 'average',
    appT: 'See why a stock moved', app: 'Open in the free app', appNote: 'iPhone and Android',
    faqT: 'How to read it',
    faq: [
      ['What do the colors mean?', 'Green tiles rose and red tiles fell in the regular session. The stronger the color, the larger the move.'],
      ['Why are the tiles the same size?', 'Many heat maps size tiles by market value, so a few giant companies fill the screen. Here every stock gets an equal tile, which makes moves in smaller companies visible too.'],
      ['Which stocks are included?', 'Ten groups of seven stocks that SIGNUM HQ follows. It is not the whole S&P 500, and a group’s average is the simple average of its stocks, not an official sector index.'],
      ['Are pre-market and after-hours moves included?', 'No. The figures cover the regular session, 9:30 a.m. to 4:00 p.m. Eastern.'],
    ] as [string, string][],
    more: 'Related', links: { today: 'What to watch today', why: 'Why stocks moved', hours: 'US market hours and holidays', rankings: 'Options and dark pool rankings' },
    disc: 'For information only. Not investment advice. Data can be delayed or contain errors.',
    link: 'US stock market heat map',
    share: 'Share', copied: 'Link copied',
  },
  ko: {
    title: '미국주식 히트맵 — 오늘 섹터별 70종목 등락률',
    desc: '오늘 미국주식 히트맵. 반도체부터 바이오까지 10개 묶음, 70종목의 등락률을 색으로 한눈에 봅니다.',
    h1: '미국주식 히트맵',
    lead: '많이 찾는 미국주식 70종목을 10개 묶음으로 나눠 등락률을 색으로 보여 줍니다. 가장 강한 묶음이 맨 위입니다.',
    closed: (d: string) => `${d} 정규장 마감 기준(미국 동부)`, live: (t: string) => `오늘 정규장 진행 중 · 미국 동부 ${t} 기준`, none: '값을 갱신하고 있습니다. 잠시 뒤 다시 확인해 주세요.',
    sum: (u: number, d: number) => `상승 ${u} · 하락 ${d}`, best: '가장 많이 오른 종목', worst: '가장 많이 내린 종목', avg: '평균',
    appT: '왜 움직였는지까지 보기', app: '무료 앱에서 열기', appNote: 'iPhone · Android',
    faqT: '보는 법',
    faq: [
      ['색은 무엇을 뜻하나요?', '초록은 정규장에서 오른 종목, 빨강은 내린 종목입니다. 색이 진할수록 많이 움직였습니다.'],
      ['칸 크기가 왜 모두 같나요?', '시가총액으로 칸 크기를 정하면 초대형주 몇 개가 화면을 채웁니다. 여기서는 모든 종목을 같은 크기로 두어 작은 종목의 움직임도 보이게 했습니다.'],
      ['어떤 종목이 들어 있나요?', 'SIGNUM HQ가 보는 10개 묶음에 7종목씩입니다. S&P 500 전체가 아니며, 묶음 평균은 종목 등락률의 단순 평균으로 공식 섹터 지수와 다릅니다.'],
      ['프리마켓과 애프터마켓도 포함되나요?', '아니요. 미국 동부 시각 오전 9시 30분부터 오후 4시까지의 정규장 등락률입니다.'],
    ] as [string, string][],
    more: '함께 보기', links: { today: '오늘 볼 것', why: '왜 움직였나', hours: '미국 증시 시간과 휴장일', rankings: '옵션·다크풀 랭킹' },
    disc: '정보 제공용이며 투자 권유가 아닙니다. 데이터는 지연되거나 오류가 있을 수 있습니다.',
    link: '미국주식 히트맵',
    share: '공유하기', copied: '링크를 복사했습니다',
  },
  ja: {
    title: '米国株ヒートマップ｜今日のセクター別70銘柄の騰落率',
    desc: '今日の米国株ヒートマップ。半導体からバイオまで10グループ、70銘柄の騰落率を色でひと目で確認できます。',
    h1: '米国株ヒートマップ',
    lead: '注目度の高い米国株70銘柄を10グループに分け、騰落率を色で表示します。最も強いグループが一番上です。',
    closed: (d: string) => `${d} 通常取引の終値時点（米国東部）`, live: (t: string) => `本日の通常取引中・米国東部 ${t} 時点`, none: '数値を更新しています。少し後にもう一度ご確認ください。',
    sum: (u: number, d: number) => `上昇 ${u}・下落 ${d}`, best: '上昇率トップ', worst: '下落率トップ', avg: '平均',
    appT: 'なぜ動いたのかまで見る', app: '無料アプリで開く', appNote: 'iPhone・Android',
    faqT: '見方',
    faq: [
      ['色は何を表しますか？', '緑は通常取引で上昇した銘柄、赤は下落した銘柄です。色が濃いほど大きく動いています。'],
      ['マスの大きさが同じなのはなぜですか？', '時価総額で大きさを決めると、一部の超大型株が画面を占めます。ここでは全銘柄を同じ大きさにして、小さな銘柄の動きも見えるようにしています。'],
      ['どの銘柄が入っていますか？', 'SIGNUM HQが見ている10グループ、各7銘柄です。S&P 500の全銘柄ではなく、グループの平均は各銘柄の騰落率の単純平均で、公式のセクター指数とは異なります。'],
      ['プレマーケットや時間外も含みますか？', 'いいえ。米国東部時間9時30分から16時までの通常取引の騰落率です。'],
    ] as [string, string][],
    more: '関連ページ', links: { today: '今日の注目', why: 'なぜ動いたのか', hours: '米国市場の取引時間と休場日', rankings: 'オプション・ダークプールのランキング' },
    disc: '情報提供を目的としたもので、投資勧誘ではありません。データには遅延や誤りが含まれる場合があります。',
    link: '米国株ヒートマップ',
    share: '共有する', copied: 'リンクをコピーしました',
  },
};
