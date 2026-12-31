/** 공통 꼬리말의 «새해» 연결 — 검색이 몰리는 때에 홈·전 페이지에서 한 번에 닿게 한다(12/30: 두 페이지로 가는 홈 링크가 0개였다). 두 번째 분기에는 뺀다 */
export const FOOTER_SEASON: ReadonlyArray<{ path: string; en: string; ko: string; ja: string }> = [
  // 계절과 무관하게 둔다 — 매일 «왜 떨어졌나·올랐나» 검색이 몰리는데 홈에서 가는 링크가 없었다(1/1)
  { path: '/why/market', en: 'Why is the stock market up or down today?', ko: '미국 증시, 오늘 왜 움직였나', ja: '米国株は今日なぜ動いた？' },
  { path: '/dogs-of-the-dow-2027', en: 'Dogs of the Dow 2027', ko: '다우의 개 2027 후보 10종목', ja: 'ダウの犬 2027年の候補10銘柄' },
  { path: '/stock-splits-2027', en: 'Stock splits in 2027', ko: '미국 주식 액면분할 2027 일정', ja: '米国株の株式分割 2027年の予定' },
];
