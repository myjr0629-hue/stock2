// 「실적 발표 뒤 가장 많이 움직인 종목」 공개 순위의 계산·문구 (2026-12-27). 자료는 earningsHistory.json(SEC 접수 시각 + 정규장 종가) 하나. 순수 함수.
import raw from '@/data/earningsHistory.json';
import { moveText } from '@/lib/seo/earningsHistory';
import type { Loc } from '@/lib/earningsWeek';

type Row = [string, string, number];
export type MoveRank = { t: string; avg: number; up: number; down: number; max: { date: string; pct: number } };
const ROUNDS = 8;
/** 많이 찾는 종목 — 순위표에 없어도 따로 보여 준다 */
export const MOVES_POPULAR = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'AMD', 'AVGO', 'NFLX', 'MU', 'PLTR', 'INTC', 'ORCL', 'COIN'] as const;

export function rankMoves(data = raw as unknown as Record<string, Row[]>): { ranks: MoveRank[]; from: string; to: string } {
  const full = Object.entries(data).filter(([, v]) => v.length === ROUNDS);   // 회차 수가 다르면 평균을 견줄 수 없다
  const ranks = full.map(([t, v]) => {
    const top = v.reduce((m, r) => (Math.abs(r[2]) > Math.abs(m[2]) ? r : m));
    return { t, avg: v.reduce((s, r) => s + Math.abs(r[2]), 0) / v.length, up: v.filter((r) => r[2] >= 0.05).length, down: v.filter((r) => r[2] <= -0.05).length, max: { date: top[0], pct: top[2] } };
  }).sort((a, b) => b.avg - a.avg || a.t.localeCompare(b.t));
  const dates = full.flatMap(([, v]) => v.map((r) => r[0])).sort();
  return { ranks, from: dates[0]!, to: dates[dates.length - 1]! };
}
export const median = (a: readonly MoveRank[]) => { const m = a.length >> 1; return a.length % 2 ? a[m]!.avg : (a[m - 1]!.avg + a[m]!.avg) / 2; };
export const avgText = (n: number) => `${n.toFixed(1)}%`;

type FaqIn = { top: string; topAvg: string; n: number; mid: string; calm: string; calmAvg: string };
export const MOVES_COPY: Record<Loc, {
  link: string; kicker: string; title: (n: number) => string; h1: string; desc: (a: FaqIn) => string;
  lead: (a: FaqIn) => string; topT: (n: number) => string; popT: string; calmT: (n: number) => string;
  col: [string, string]; line: (r: MoveRank) => string; note: (n: number, from: string, to: string) => string;
  faqT: string; faq: (a: FaqIn) => [string, string][]; appT: string; app: string; appNote: string; more: string; hub: string; week: string; disc: string;
}> = {
  en: {
    link: 'Stocks that move most after earnings', kicker: 'Earnings reactions', title: (n) => `Stocks That Move Most After Earnings: Top ${n} by Last 8 Reports`, h1: 'Stocks that move the most after earnings',
    desc: (a) => `${a.n} US stocks ranked by average one-day move over their last 8 earnings reports. ${a.top} leads at ${a.topAvg}. The median stock moved ${a.mid}.`,
    lead: (a) => `Average size of the one-day move over the last 8 reports, up or down. The median of ${a.n} stocks is ${a.mid}.`,
    topT: (n) => `Top ${n}`, popT: 'Widely followed stocks', calmT: (n) => `The ${n} calmest`, col: ['Stock', 'Average move'],
    line: (r) => `Up ${r.up}, down ${r.down}. Largest ${moveText(r.max.pct)}`,
    note: (n, from, to) => `${n} stocks with 8 consecutive reports we could date from SEC filings, reported between ${from} and ${to}. Each move compares regular-session closes before and after the report.`,
    faqT: 'Common questions', faq: (a) => [
      ['Which stock moves the most after earnings?', `${a.top}, among the ${a.n} stocks here. Its average one-day move over the last 8 reports was ${a.topAvg}.`],
      ['How much does a typical stock move after earnings?', `The median here is ${a.mid}. Half the stocks moved more than that on average, and half moved less.`],
      ['Which stock moves the least?', `${a.calm}, with an average of ${a.calmAvg}.`],
      ['Does a big past move mean the next one will be big?', 'Not necessarily. Past size does not tell you the direction, and each report is different. Option prices show what the market expects for the next one.'],
    ],
    appT: 'See the expected move before the next report', app: 'Get the free app', appNote: 'iPhone and Android.', more: 'More', hub: 'Earnings dates by stock', week: 'Earnings this week', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '실적 발표 뒤 가장 많이 움직인 종목', kicker: '실적과 주가', title: (n) => `실적 발표 후 주가 변동 큰 미국 주식 ${n} (최근 8번 평균)`, h1: '실적 발표 뒤 가장 많이 움직인 미국 주식',
    desc: (a) => `미국 주식 ${a.n}종목을 최근 실적 8번의 하루 평균 변동폭으로 줄 세웠습니다. 1위는 ${a.top}, 평균 ${a.topAvg}. 가운데 종목은 ${a.mid}입니다.`,
    lead: (a) => `최근 실적 8번 동안 하루에 움직인 폭의 평균입니다. 오른 날과 내린 날을 모두 셉니다. ${a.n}종목의 중간값은 ${a.mid}입니다.`,
    topT: (n) => `상위 ${n}종목`, popT: '많이 찾는 종목', calmT: (n) => `가장 덜 움직인 ${n}종목`, col: ['종목', '평균 변동폭'],
    line: (r) => `오름 ${r.up}번, 내림 ${r.down}번. 최대 ${moveText(r.max.pct)}`,
    note: (n, from, to) => `미국 증권거래위원회 공시로 발표일을 확인한 실적이 8번 연속 있는 ${n}종목입니다. 발표 기간은 ${from}부터 ${to}까지이고, 발표 전후 정규장 종가를 비교했습니다.`,
    faqT: '자주 묻는 질문', faq: (a) => [
      ['실적 발표 뒤 가장 많이 움직인 종목은 무엇인가요?', `여기 있는 ${a.n}종목 가운데 ${a.top}입니다. 최근 8번의 하루 평균 변동폭이 ${a.topAvg}였습니다.`],
      ['보통은 얼마나 움직이나요?', `중간값은 ${a.mid}입니다. 절반은 평균적으로 이보다 크게, 절반은 작게 움직였습니다.`],
      ['가장 덜 움직인 종목은요?', `${a.calm}입니다. 평균 ${a.calmAvg}였습니다.`],
      ['과거에 크게 움직였으면 다음에도 크게 움직이나요?', '꼭 그렇지는 않습니다. 과거 변동폭은 방향을 알려 주지 않고, 실적마다 사정이 다릅니다. 다음 발표에 대한 시장의 예상은 옵션 가격에서 볼 수 있습니다.'],
    ],
    appT: '다음 실적의 예상 변동폭을 앱에서 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', more: '함께 보기', hub: '종목별 실적 발표일', week: '이번 주 실적 발표', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '決算発表後に最も動いた銘柄ランキング', kicker: '決算と株価', title: (n) => `決算発表後に最も動いた米国株ランキング${n}（直近8回の平均）`, h1: '決算後に最も動いた米国株',
    desc: (a) => `米国株${a.n}銘柄を、直近8回の決算後1日の平均変動幅で順位付け。1位は${a.top}で平均${a.topAvg}。中央値は${a.mid}です。`,
    lead: (a) => `直近8回の決算で、1日に動いた幅の平均です。上昇と下落の両方を数えています。${a.n}銘柄の中央値は${a.mid}です。`,
    topT: (n) => `上位${n}銘柄`, popT: '人気の銘柄', calmT: (n) => `最も動かなかった${n}銘柄`, col: ['銘柄', '平均変動幅'],
    line: (r) => `上昇${r.up}回、下落${r.down}回。最大${moveText(r.max.pct)}`,
    note: (n, from, to) => `米証券取引委員会への提出書類で発表日を確認できた決算が8回続いている${n}銘柄です。発表期間は${from}から${to}まで。発表前後の通常取引の終値を比べています。`,
    faqT: 'よくある質問', faq: (a) => [
      ['決算発表後に最も動いた米国株は？', `ここにある${a.n}銘柄の中では${a.top}です。直近8回の1日の平均変動幅は${a.topAvg}でした。`],
      ['普通はどのくらい動く？', `中央値は${a.mid}です。半分の銘柄は平均でこれより大きく、半分は小さく動きました。`],
      ['最も動かなかった銘柄は？', `${a.calm}で、平均${a.calmAvg}でした。`],
      ['過去に大きく動いた銘柄は次も大きく動く？', 'そうとは限りません。過去の変動幅から方向は分からず、決算ごとに事情も異なります。次の決算に対する市場の予想は、オプション価格から読み取れます。'],
    ],
    appT: '次の決算の予想変動幅をアプリで見る', app: '無料アプリを入手', appNote: 'iPhone・Android', more: 'あわせて見る', hub: '銘柄別の決算発表日', week: '今週の決算発表', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};
