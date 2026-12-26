// 기업용 «왜 움직였나» 안내 문구 (12/26). 값·범위는 이미 메일로 보낸 제안과 같다.
// 견본 문장은 공개 이유 화면에 실제로 실린 것만 쓴다(AMD 12/22).
export const WHY_BUSINESS_PATH = 'business';

export const WHY_BUSINESS_COPY = {
  en: {
    link: 'For newsletters, communities and IR teams: get these lines by email',
    title: 'Why-It-Moved Lines for Newsletters, Trading Communities and IR Teams',
    description: 'You pick the U.S. stocks. After each trading day we email one sentence per stock on why it moved, with a link to the news report. From $149 a month, first 7 days free.',
    sampleH: 'Sample line',
    sample: 'Chip stocks fell after the House passed a sweeping export control bill limiting AI chip sales to China, and AMD dropped with the group.',
    sampleSource: 'AMD · Dec 22, 2026 · Source: The Motley Fool',
    cta: 'Ask for a free week', ctaSub: 'Email us up to 15 tickers. No card needed.',
    subject: 'Free week of why-it-moved lines',
    getH: 'What you get',
    get: [
      'One sentence per stock with the publisher’s name and a link to the report.',
      'A plain “no reported cause found” when the news does not explain the move. Expect this often with small caps.',
      'You can change your ticker list once a week.',
      'Lines are drafted with AI and checked against the headline of the linked report before they go out.',
    ],
    priceH: 'Price per month',
    plans: [
      ['Starter', '$149', '15 stocks, 1 language, email'],
      ['Team', '$249', '30 stocks, 2 languages, email plus a version to post in Slack or Discord'],
      ['Desk', '$399', '50 stocks, English, Japanese and Korean, email plus a version to post in Slack or Discord'],
    ],
    terms: 'After the free week you pay monthly by card or invoice. Cancel any time before the next month starts.',
    faq: [
      ['Can I show the lines to my readers?', 'The plans cover use inside your team, including research for your own writing. Showing our lines to readers or app users needs a separate written agreement. Email us and tell us where they would appear.'],
      ['Do you send prices or trading advice?', 'No. We send the reported reason and its source. Prices, ratings, price targets and trade ideas are not included.'],
      ['When do the lines arrive?', 'Once per U.S. trading day, after the regular close. We agree the time with you during the free week.'],
    ] as [string, string][],
  },
  ko: {
    link: '뉴스레터·커뮤니티·IR 팀이라면: 이 문장을 메일로 받아 보세요',
    title: '기업용 «미국 주식, 왜 움직였나» — 뉴스레터·투자 커뮤니티·IR 팀',
    description: '미국 종목을 고르면 거래일마다 장 마감 뒤에 등락 이유를 종목당 한 문장으로 정리해 근거 기사 링크와 함께 메일로 보냅니다. 월 $149부터, 첫 7일은 무료입니다.',
    sampleH: '견본 문장',
    sample: '하원이 중국의 첨단 AI 칩 접근을 제한하는 포괄적 수출통제 법안을 통과시키면서 반도체주가 하락했고, AMD도 업종과 함께 떨어졌습니다.',
    sampleSource: 'AMD · 2026년 12월 22일 · 출처: The Motley Fool',
    cta: '무료 7일 신청하기', ctaSub: '종목을 15개까지 메일로 보내 주세요. 카드는 필요 없습니다.',
    subject: '기업용 등락 이유 7일 무료 신청',
    getH: '받아 보는 내용',
    get: [
      '종목당 한 문장과 매체 이름, 기사 링크를 드립니다.',
      '기사로 설명되지 않는 날에는 «확인된 이유가 없다»고 그대로 적습니다. 소형주는 이런 날이 많습니다.',
      '종목 목록은 일주일에 한 번 바꿀 수 있습니다.',
      '문장은 AI가 초안을 쓰고, 보내기 전에 근거 기사의 제목과 대조합니다.',
    ],
    priceH: '월 요금',
    plans: [
      ['스타터', '$149', '15종목, 언어 1개, 메일'],
      ['팀', '$249', '30종목, 언어 2개, 메일과 슬랙·디스코드 게시용 글'],
      ['데스크', '$399', '50종목, 한국어·영어·일본어, 메일과 슬랙·디스코드 게시용 글'],
    ],
    terms: '무료 7일이 지나면 카드나 청구서로 매달 결제합니다. 다음 달이 시작되기 전에 언제든 해지할 수 있습니다.',
    faq: [
      ['독자에게 문장을 그대로 보여 줘도 되나요?', '기본 요금은 팀 안에서 쓰는 용도이며, 직접 쓰는 글의 자료로 활용할 수 있습니다. 문장을 독자나 앱 사용자에게 그대로 보여 주려면 별도 서면 계약이 필요합니다. 어디에 실을지 메일로 알려 주세요.'],
      ['시세나 투자 의견도 보내나요?', '아닙니다. 보도된 이유와 출처만 보냅니다. 시세, 투자 등급, 목표가, 매매 의견은 들어 있지 않습니다.'],
      ['언제 도착하나요?', '미국 거래일마다 한 번, 정규장 마감 뒤에 보냅니다. 정확한 시각은 무료 기간에 함께 정합니다.'],
    ] as [string, string][],
  },
  ja: {
    link: 'ニュースレター・投資コミュニティ・IR担当の方へ：この一文をメールで受け取る',
    title: '法人向け「米国株が動いた理由」— ニュースレター・投資コミュニティ・IR担当者へ',
    description: '米国株の銘柄を選ぶだけで、取引日ごとに引け後、値動きの理由を1銘柄1文にまとめ、出典記事のリンクを付けてメールでお届けします。月額149ドルから、最初の7日間は無料です。',
    sampleH: '見本',
    sample: '米下院が中国向け先端AIチップの輸出を制限する包括的な輸出規制法案を可決したことで半導体株が下落し、AMDも業界全体とともに値を下げました。',
    sampleSource: 'AMD · 2026年12月22日 · 出典：The Motley Fool',
    cta: '7日間の無料利用を申し込む', ctaSub: '15銘柄までメールでお送りください。カードは不要です。',
    subject: '法人向け「動いた理由」7日間無料の申し込み',
    getH: 'お届けする内容',
    get: [
      '1銘柄につき1文と、媒体名、記事へのリンクをお送りします。',
      '報道で説明できない日は「確認できた理由なし」とそのまま記載します。小型株ではよくあります。',
      '銘柄リストは週に1回変更できます。',
      '文章はAIが下書きし、送信前に出典記事の見出しと照合します。',
    ],
    priceH: '月額料金',
    plans: [
      ['スターター', '149ドル', '15銘柄、1言語、メール'],
      ['チーム', '249ドル', '30銘柄、2言語、メールとSlack・Discord投稿用の文面'],
      ['デスク', '399ドル', '50銘柄、日本語・英語・韓国語、メールとSlack・Discord投稿用の文面'],
    ],
    terms: '無料期間の終了後は、カードまたは請求書で毎月お支払いいただきます。翌月が始まる前ならいつでも解約できます。',
    faq: [
      ['読者にそのまま見せてもよいですか？', '各プランはチーム内での利用が対象で、ご自身の記事を書くための資料としてもお使いいただけます。文章を読者やアプリの利用者にそのまま表示する場合は、別途書面での契約が必要です。掲載場所をメールでお知らせください。'],
      ['株価や投資判断も届きますか？', 'いいえ。報道された理由と出典のみをお送りします。株価、格付け、目標株価、売買の提案は含みません。'],
      ['いつ届きますか？', '米国の取引日ごとに1回、通常取引の終了後にお送りします。時刻は無料期間中に相談して決めます。'],
    ] as [string, string][],
  },
};
