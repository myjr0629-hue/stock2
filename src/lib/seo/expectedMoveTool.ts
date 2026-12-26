// 예상 변동폭 계산기(/tools/expected-move) — 입력값만으로 계산한다. 공급사 호출 없음. (2026-12-26)
export type EmLoc = 'en' | 'ko' | 'ja';
export const EM_LOCALES = ['ko', 'en', 'ja'] as const;
export interface EmResult { move: number; pct: number; low: number; high: number }
const pos = (v: number) => Number.isFinite(v) && v > 0;
const result = (price: number, move: number): EmResult => ({ move, pct: (move / price) * 100, low: Math.max(0, price - move), high: price + move });

/** ATM 스트래들 = 콜 + 풋. 양쪽 다 0보다 커야 한다. */
export function straddleMove(price: number, call: number, put: number): EmResult | null {
  return pos(price) && pos(call) && pos(put) ? result(price, call + put) : null;
}
/** 내재변동성(연율 %) → 1표준편차 = 주가 × IV × √(달력일/365) */
export function ivMove(price: number, ivPct: number, days: number): EmResult | null {
  return pos(price) && pos(ivPct) && pos(days) ? result(price, price * (ivPct / 100) * Math.sqrt(days / 365)) : null;
}
export const EM_EXAMPLE = { price: '100', call: '4.70', put: '4.40', iv: '40', days: '30' };

export const EM_COPY = {
  en: {
    title: 'Expected Move Calculator for Stock Options (Free)',
    desc: 'Work out a stock’s expected move from the at-the-money call and put prices, or from implied volatility and days to expiration. Free, no sign-up.',
    h1: 'Expected move calculator',
    lead: 'Enter prices from your broker’s option chain. The calculator shows how far the options market is pricing the stock to move by expiration, up or down.',
    aT: 'From call and put prices', bT: 'From implied volatility',
    price: 'Stock price ($)', call: 'At-the-money call price ($)', put: 'At-the-money put price ($)', iv: 'Implied volatility (% per year)', days: 'Days to expiration',
    move: 'Expected move', range: 'Range at expiration', bad: 'Enter numbers above zero in every box.', ex: 'The numbers filled in are an example. Replace them with your own.',
    faqT: 'How it works',
    faq: [
      ['Which options should I use?', 'Use the call and the put at the strike closest to the current stock price, with the same expiration date. For an earnings report, pick the first expiration after the report. The middle of the bid and ask is usually a better input than the last trade.'],
      ['How is it calculated?', 'The first method adds the call and put prices together. That total is also roughly how far the stock has to move by expiration before a buyer of both options breaks even. The second method is stock price × implied volatility × √(days ÷ 365).'],
      ['Why do the two results differ?', 'The volatility formula gives one standard deviation, a range the stock would stay inside about 68% of the time if volatility turned out as priced. At-the-money call plus put is usually close to 80% of that figure, so the first result tends to be smaller.'],
      ['Does it tell me which way the stock will go?', 'No. It measures size only. The stock can also finish outside the range.'],
    ],
    appT: 'See it without typing', app: 'Get the free app', appNote: 'iOS and Android. Expected moves for upcoming earnings, already worked out.', more: 'See also',
    links: { earnings: 'Upcoming earnings with expected moves', concept: 'How to read an earnings expected move', opex: '2027 options expiration dates' },
    disc: 'For information only. Not investment advice.',
  },
  ko: {
    title: '예상 변동폭 계산기 — 옵션 가격으로 계산 (무료)',
    desc: '등가격 콜·풋 가격이나 내재변동성과 남은 날짜를 넣으면 옵션 시장이 보는 주가의 예상 변동폭과 범위를 계산합니다. 가입 없이 무료입니다.',
    h1: '예상 변동폭 계산기',
    lead: '증권사 앱의 옵션 시세를 넣어 보세요. 만기까지 주가가 위아래로 얼마나 움직일 것으로 옵션 가격에 반영돼 있는지 계산합니다.',
    aT: '콜·풋 가격으로 계산', bT: '내재변동성으로 계산',
    price: '주가 ($)', call: '등가격 콜 가격 ($)', put: '등가격 풋 가격 ($)', iv: '내재변동성 (연 %)', days: '만기까지 남은 날',
    move: '예상 변동폭', range: '만기 때 주가 범위', bad: '모든 칸에 0보다 큰 숫자를 넣어 주세요.', ex: '지금 들어 있는 숫자는 예시입니다. 원하는 값으로 바꿔 주세요.',
    faqT: '계산 방법',
    faq: [
      ['어떤 옵션 가격을 넣나요?', '현재 주가와 가장 가까운 행사가의 콜과 풋을 같은 만기로 고르세요. 실적 발표를 볼 때는 발표 뒤 처음 오는 만기를 씁니다. 마지막 체결가보다 매수·매도 호가의 중간값이 더 정확한 편입니다.'],
      ['어떻게 계산하나요?', '첫 번째 방법은 콜과 풋 가격을 더합니다. 두 옵션을 모두 산 사람이 만기에 본전이 되려면 주가가 대략 이만큼 움직여야 합니다. 두 번째 방법은 주가 × 내재변동성 × √(남은 날 ÷ 365)입니다.'],
      ['두 결과는 왜 다른가요?', '내재변동성 식은 1표준편차를 구합니다. 변동성이 가격에 반영된 대로라면 약 68% 확률로 주가가 머무는 범위입니다. 등가격 콜과 풋의 합은 보통 이 값의 80% 정도라 첫 번째 결과가 더 작게 나옵니다.'],
      ['오를지 내릴지도 알 수 있나요?', '아니요. 움직임의 크기만 보여 줍니다. 주가가 범위 밖에서 끝날 수도 있습니다.'],
    ],
    appT: '입력 없이 바로 보기', app: '무료 앱 받기', appNote: 'iOS·Android. 다가오는 실적의 예상 변동폭을 미리 계산해 보여 줍니다.', more: '함께 보기',
    links: { earnings: '다가오는 실적과 예상 변동폭', concept: '실적 예상 변동폭 읽는 법', opex: '2027년 옵션 만기일' },
    disc: '정보 제공 목적이며 투자 자문이 아닙니다.',
  },
  ja: {
    title: '予想変動幅の計算ツール — オプション価格から計算（無料）',
    desc: 'ATMのコールとプットの価格、またはインプライド・ボラティリティと残り日数を入力すると、株価の予想変動幅とレンジを計算します。登録不要・無料。',
    h1: '予想変動幅の計算ツール',
    lead: '証券会社のオプション価格を入力してください。満期までに株価が上下にどれだけ動くとオプション市場が見込んでいるかを計算します。',
    aT: 'コールとプットの価格から', bT: 'インプライド・ボラティリティから',
    price: '株価（$）', call: 'ATMコールの価格（$）', put: 'ATMプットの価格（$）', iv: 'インプライド・ボラティリティ（年率%）', days: '満期までの日数',
    move: '予想変動幅', range: '満期時の株価レンジ', bad: 'すべての欄に0より大きい数字を入力してください。', ex: '入力済みの数字は例です。ご自身の値に置き換えてください。',
    faqT: '計算方法',
    faq: [
      ['どのオプションの価格を入れますか？', '現在の株価に最も近い権利行使価格のコールとプットを、同じ満期日で選びます。決算を見る場合は、発表後に最初に来る満期日を使います。直近の約定価格よりも、買い気配と売り気配の中間値のほうが実態に近い傾向があります。'],
      ['どのように計算しますか？', '1つ目の方法は、コールとプットの価格を足します。両方を買った人が満期時に損益ゼロになるには、株価がおおよそこの幅だけ動く必要があります。2つ目の方法は、株価 × インプライド・ボラティリティ × √（残り日数 ÷ 365）です。'],
      ['2つの結果が違うのはなぜ？', 'ボラティリティの式は1標準偏差を求めます。価格に織り込まれたとおりの変動なら、約68%の確率で株価が収まる範囲です。ATMのコールとプットの合計は通常その80%ほどなので、1つ目の結果のほうが小さくなります。'],
      ['上がるか下がるかも分かりますか？', 'いいえ。分かるのは動きの大きさだけです。株価がレンジの外で終わることもあります。'],
    ],
    appT: '入力せずに見る', app: '無料アプリを入手', appNote: 'iOS・Android対応。今後の決算の予想変動幅を計算済みで表示します。', more: 'あわせて読む',
    links: { earnings: '今後の決算と予想変動幅', concept: '決算の予想変動幅の読み方', opex: '2027年のオプション満期日' },
    disc: '情報提供を目的としたもので、投資助言ではありません。',
  },
} as const;
