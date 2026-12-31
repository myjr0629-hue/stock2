// 「S&P 500 2027년 전망」 — /sp500-forecast-2027. 회사들이 공개한 연말 목표치만 모은다. 우리 전망은 싣지 않는다. (2026-12-27)
//   자료는 spTargets2027.json(두 갈래 조사 대조). 지수 종가 spx 는 연말(12/31) 종가가 나오면 yearReturns2026.json 과 같은 날 바꾼다.
import raw from '@/data/spTargets2027.json';
import type { Loc } from '@/lib/earningsWeek';
import { longDate } from '@/lib/seo/stockSplits';

export type Target = { firm: string; target: number; date: string; prev?: number; src: string };
const D = raw as unknown as { checked: string; spx: { asOf: string; close: number; base: number }; t2027: Target[]; t2026: { firm: string; target: number }[] };
const NAMES: Record<string, [string, string]> = {
  'Goldman Sachs': ['골드만삭스', 'ゴールドマン・サックス'], 'Morgan Stanley': ['모건스탠리', 'モルガン・スタンレー'], JPMorgan: ['JP모건', 'JPモルガン'], 'Bank of America': ['뱅크오브아메리카', 'バンク・オブ・アメリカ'], Citi: ['씨티', 'シティ'],
  'Wells Fargo': ['웰스파고', 'ウェルズ・ファーゴ'], 'Wells Fargo Investment Institute': ['웰스파고 투자연구소', 'ウェルズ・ファーゴ投資研究所'], UBS: ['UBS', 'UBS'], 'UBS Global Wealth Management': ['UBS 자산관리', 'UBSウェルス・マネジメント'],
  'Deutsche Bank': ['도이체방크', 'ドイツ銀行'], Barclays: ['바클레이스', 'バークレイズ'], 'Societe Generale': ['소시에테제네랄', 'ソシエテ・ジェネラル'], Oppenheimer: ['오펜하이머', 'オッペンハイマー'], 'Evercore ISI': ['에버코어 ISI', 'エバコアISI'],
  'Yardeni Research': ['야데니 리서치', 'ヤルデニ・リサーチ'], Fundstrat: ['펀드스트랫', 'ファンドストラット'], Jefferies: ['제프리스', 'ジェフリーズ'], Stifel: ['스티펠', 'スティーフェル'], 'Piper Sandler': ['파이퍼샌들러', 'パイパー・サンドラー'],
  'Ned Davis Research': ['네드 데이비스 리서치', 'ネッド・デービス・リサーチ'], 'BNP Paribas': ['BNP파리바', 'BNPパリバ'], 'J.P. Morgan Wealth Management': ['JP모건 자산관리', 'JPモルガン・ウェルス・マネジメント'], 'Capital Economics': ['캐피털 이코노믹스', 'キャピタル・エコノミクス'], 'BCA Research': ['BCA 리서치', 'BCAリサーチ'], 'Seaport Research Partners': ['시포트 리서치', 'シーポート・リサーチ'], 'Canaccord Genuity': ['캐나코드 제뉴이티', 'カナコード・ジェニュイティ'], Truist: ['트루이스트', 'トゥルイスト'], 'Cantor Fitzgerald': ['캔터 피츠제럴드', 'キャンター・フィッツジェラルド'], Scotiabank: ['스코샤은행', 'スコシアバンク'], 'LPL Financial': ['LPL파이낸셜', 'LPLファイナンシャル'],
};
export const firmName = (f: string, l: Loc) => (l === 'en' ? f : NAMES[f]?.[l === 'ko' ? 0 : 1] ?? f);
export const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
export const num = (n: number) => Math.round(n).toLocaleString('en-US');
export const pctOf = (t: number, base: number) => { const p = (t / base - 1) * 100; return `${p < 0 ? '−' : '+'}${Math.abs(p).toFixed(1)}%`; };

export function spTargets() {
  const rows = [...D.t2027].sort((a, b) => b.target - a.target || a.firm.localeCompare(b.firm)), last = [...D.t2026].sort((a, b) => b.target - a.target || a.firm.localeCompare(b.firm)), c = D.spx.close;
  return { rows, last, spx: D.spx, checked: D.checked, full: D.spx.asOf === '2026-12-31', med: median(rows.map((r) => r.target)), hi: rows[0]!, lo: rows[rows.length - 1]!, med26: median(last.map((r) => r.target)), over: last.filter((r) => r.target > c).length };
}
export type TFacts = { n: number; med: string; medP: string; medA: string; up: boolean; hi: string; hiF: string; hiP: string; lo: string; loF: string; loP: string; close: string; asOf: string; checked: string; n26: number; med26: string; over: number; under: number; diff26: string; miss: 'above' | 'below'; ret: string; full: boolean; lo26: string; hi26: string; big: [string, string, string][] };
export function tFacts(l: Loc): TFacts {
  const h = spTargets(), c = h.spx.close, names = (v: number) => h.rows.filter((r) => r.target === v).map((r) => firmName(r.firm, l)).join(l === 'ja' ? '、' : ', ');
  return { n: h.rows.length, med: num(h.med), medP: pctOf(h.med, c), medA: pctOf(h.med, c).slice(1), up: h.med >= c, hi: num(h.hi.target), hiF: names(h.hi.target), hiP: pctOf(h.hi.target, c), lo: num(h.lo.target), loF: names(h.lo.target), loP: pctOf(h.lo.target, c), close: c.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), asOf: longDate(h.spx.asOf, l), checked: longDate(h.checked, l),
    n26: h.last.length, med26: num(h.med26), over: h.over, under: h.last.length - h.over, diff26: `${Math.abs((c / h.med26 - 1) * 100).toFixed(1)}%`, miss: c >= h.med26 ? 'above' : 'below', ret: pctOf(c, h.spx.base), full: h.full, lo26: num(h.last[h.last.length - 1]!.target), hi26: num(h.last[0]!.target),
    big: ['Goldman Sachs', 'Morgan Stanley', 'JPMorgan', 'Citi'].flatMap((f) => { const r = h.rows.find((x) => x.firm === f); return r ? [[firmName(f, l), num(r.target), longDate(r.date, l)] as [string, string, string]] : []; }) };
}

type Copy = {
  link: string; kicker: string; title: (a: TFacts) => string; h1: string; desc: (a: TFacts) => string; lead: (a: TFacts) => string; stats: (a: TFacts) => [string, string, string][];
  tblT: string; col: [string, string]; from: (p: string) => string; src: string; note: (a: TFacts) => string;
  lastT: (a: TFacts) => string; last: (a: TFacts) => string; lastC: [string, string]; lastN: (a: TFacts) => string;
  faqT: string; faq: (a: TFacts) => [string, string][]; appT: string; app: string; appNote: string; more: string; disc: string;
};
export const SPT_COPY: Record<Loc, Copy> = {
  en: {
    link: 'S&P 500 forecast 2027', kicker: 'Wall Street targets', title: (a) => `S&P 500 Forecast 2027: ${a.n} Wall Street Targets in One Table`, h1: 'S&P 500 forecast for 2027',
    desc: (a) => `${a.n} published targets for the S&P 500 at the end of 2027. Median ${a.med} (${a.medP}), highest ${a.hi} from ${a.hiF}, lowest ${a.lo} from ${a.loF}. See how the 2026 targets did.`,
    lead: (a) => `The median of ${a.n} Wall Street targets for the end of 2027 is ${a.med}. That is ${a.medA} ${a.up ? 'above' : 'below'} the ${a.asOf} close of ${a.close}.`,
    stats: (a) => [['Highest', a.hi, a.hiF], ['Lowest', a.lo, a.loF]], tblT: 'Targets by firm', col: ['Firm', 'End of 2027'], from: (p) => `previously ${p}`, src: 'Source', note: (a) => `Percentages compare each target with the ${a.asOf} close. Dividends are not included. Checked ${a.checked}. Not in the table: Wells Fargo Investment Institute (8,200 to 8,400) and LPL Research (8,150 to 8,250) gave ranges, and RBC's 8,050 is a 12-month target.`,
    lastT: (a) => (a.full ? 'How did the 2026 targets do?' : 'How are the 2026 targets doing?'), last: (a) => `A year ago, the median of ${a.n26} targets for the end of 2026 was ${a.med26}. The index ${a.full ? 'finished' : 'was'} ${a.diff26} ${a.miss} that${a.full ? '' : ` on ${a.asOf}`}, up ${a.ret.slice(1)} for the year. ${a.over} of the ${a.n26} targets were higher than the index and ${a.under} were lower.`,
    lastC: ['Firm', 'Target for end of 2026'], lastN: () => 'Targets as published by late December 2025. Firms often change them during the year. Percentages show how far each target was from the index.',
    faqT: 'Questions', faq: (a) => [
      ['What is the S&P 500 forecast for the end of 2027?', `The median of ${a.n} published targets is ${a.med}. They range from ${a.lo} to ${a.hi}.`],
      ...a.big.map(([f, t, d]) => [`What is ${f}'s S&P 500 target for 2027?`, `${t}, published on ${d}.`] as [string, string]),
      ['Is there an S&P 500 forecast for 2027 by month?', 'These targets are for the end of the year only. They do not say what the index will do in any month.'],
      ['Are these targets reliable?', `Not on their own. The 2026 targets ranged widely, from ${a.lo26} to ${a.hi26}, and firms revise them as the market moves.`],
    ] as [string, string][],
    appT: 'See why the market moved today, in one line', app: 'Get the free app', appNote: 'iPhone and Android', more: 'More', disc: 'These are the published views of the firms named, not ours. Information only. Not investment advice.',
  },
  ko: {
    link: 'S&P 500 2027년 전망', kicker: '월가 목표치', title: (a) => `S&P 500 2027년 전망: 월가 목표치 ${a.n}개 한눈에 보기`, h1: '2027년 미국 증시 전망: S&P 500 목표치',
    desc: (a) => `월가가 낸 2027년 말 S&P 500 목표치 ${a.n}개를 모았습니다. 중간값 ${a.med}(${a.medP}), 최고 ${a.hi}(${a.hiF}), 최저 ${a.lo}(${a.loF}). 2026년 목표치가 얼마나 맞았는지도 볼 수 있습니다.`,
    lead: (a) => `월가가 낸 2027년 말 목표치 ${a.n}개의 중간값은 ${a.med}입니다. ${a.asOf} 종가 ${a.close}보다 ${a.medA} ${a.up ? '높습니다' : '낮습니다'}.`,
    stats: (a) => [['가장 높은 목표', a.hi, a.hiF], ['가장 낮은 목표', a.lo, a.loF]], tblT: '회사별 목표치', col: ['회사', '2027년 말'], from: (p) => `이전 ${p}`, src: '출처', note: (a) => `등락률은 ${a.asOf} 종가와 비교한 값이고 배당은 뺐습니다. ${a.checked}에 확인했습니다. 목표를 범위로 낸 웰스파고 투자연구소(8,200~8,400)와 LPL 리서치(8,150~8,250), 12개월 목표인 RBC(8,050)는 표에서 뺐습니다.`,
    lastT: () => '2026년 목표치는 얼마나 맞았나요?', last: (a) => `1년 전에 나온 2026년 말 목표치 ${a.n26}개의 중간값은 ${a.med26}이었습니다. ${a.full ? '지수는 그보다' : `${a.asOf} 지수는 그보다`} ${a.diff26} ${a.miss === 'above' ? '높고' : '낮고'}, 2026년에 ${a.ret.slice(1)} 올랐습니다. ${a.n26}개 가운데 ${a.over}개는 지수보다 높았고 ${a.under}개는 낮았습니다.`,
    lastC: ['회사', '2026년 말 목표'], lastN: () => '2025년 12월 말까지 나온 목표치입니다. 회사들은 해 중간에 목표치를 자주 고칩니다. 등락률은 목표치가 지수와 얼마나 달랐는지를 뜻합니다.',
    faqT: '자주 묻는 질문', faq: (a) => [
      ['2027년 말 S&P 500 전망은 얼마인가요?', `공개된 목표치 ${a.n}개의 중간값은 ${a.med}입니다. 가장 낮은 값은 ${a.lo}, 가장 높은 값은 ${a.hi}입니다.`],
      ...a.big.map(([f, t, d]) => [`${f}의 2027년 S&P 500 목표치는 얼마인가요?`, `${t}이며, ${d}에 나왔습니다.`] as [string, string]),
      ['목표치를 그대로 믿어도 되나요?', `목표치만으로 판단하기는 어렵습니다. 2026년 목표치도 ${a.lo26}부터 ${a.hi26}까지 크게 갈렸고, 회사들은 시장이 움직이면 목표치를 고칩니다.`],
    ] as [string, string][],
    appT: '오늘 시장이 왜 움직였는지 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', more: '함께 보기', disc: '각 회사가 공개한 전망이며 저희 의견이 아닙니다. 정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: 'S&P500の2027年予想', kicker: 'ウォール街の目標値', title: (a) => `S&P500の2027年末予想：ウォール街の目標値${a.n}件の一覧`, h1: '2027年の米国株見通し：S&P500の目標値',
    desc: (a) => `2027年末のS&P500について公表された目標値${a.n}件。中央値${a.med}（${a.medP}）、最高${a.hi}（${a.hiF}）、最低${a.lo}（${a.loF}）。2026年の目標値の結果も掲載。`,
    lead: (a) => `ウォール街が公表した2027年末の目標値${a.n}件の中央値は${a.med}です。${a.asOf}の終値${a.close}より${a.medA}${a.up ? '高い' : '低い'}水準です。`,
    stats: (a) => [['最も高い目標', a.hi, a.hiF], ['最も低い目標', a.lo, a.loF]], tblT: '会社別の目標値', col: ['会社', '2027年末'], from: (p) => `以前は${p}`, src: '出典', note: (a) => `騰落率は${a.asOf}の終値との比較で、配当は含みません。${a.checked}に確認しました。目標を範囲で示したウェルズ・ファーゴ投資研究所（8,200～8,400）とLPLリサーチ（8,150～8,250）、12カ月の目標であるRBC（8,050）は表に含めていません。`,
    lastT: () => '2026年の目標値はどのくらい当たった？', last: (a) => `1年前に出ていた2026年末の目標値${a.n26}件の中央値は${a.med26}でした。${a.full ? '指数は' : `${a.asOf}の指数は`}それより${a.diff26}${a.miss === 'above' ? '高く' : '低く'}、年間では${a.ret}です。${a.n26}件のうち${a.over}件は指数より高く、${a.under}件は低い値でした。`,
    lastC: ['会社', '2026年末の目標'], lastN: () => '2025年12月末までに公表された目標値です。各社は年の途中でよく修正します。騰落率は、目標値と指数の差を示します。',
    faqT: 'よくある質問', faq: (a) => [
      ['2027年末のS&P500の予想は？', `公表された目標値${a.n}件の中央値は${a.med}です。最も低い値は${a.lo}、最も高い値は${a.hi}です。`],
      ...a.big.map(([f, t, d]) => [`${f}の2027年のS&P500目標値は？`, `${t}で、${d}に公表されました。`] as [string, string]),
      ['目標値はそのまま信じてよいですか？', `目標値だけで判断するのは難しいです。2026年の目標値も${a.lo26}から${a.hi26}まで大きく分かれ、各社は相場が動くと目標値を修正します。`],
    ] as [string, string][],
    appT: '今日の相場が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', more: 'あわせて読む', disc: '各社が公表した見通しであり、当社の意見ではありません。情報提供のみを目的とし、投資助言ではありません。',
  },
};
