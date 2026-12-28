import type { Loc } from '@/lib/earningsWeek';
import { longDate } from '@/lib/seo/stockSplits';

/** 오픈AI 상장 현황 — SEC 제출 목록에서 공개 신고서(S-1)가 없음을 확인한 날. 공개 신고서·날짜·티커가 나오면 이 파일의 문장을 함께 고친다. */
export const OPENAI_CHECKED = '2026-12-29';
export const OPENAI_ANNOUNCED = '2026-06-08';
/** 비공개 제출 → 공개 신고서 → 첫 거래. SEC 제출 목록(DRS·S-1)과 첫 거래일 */
export const PATHS = [
  { ticker: 'ANT', confidential: '2026-06-01', filed: '2026-10-26', traded: '2026-11-19' },
  { ticker: 'SPCX', confidential: '2026-03-30', filed: '2026-05-20', traded: '2026-06-12' },
] as const;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
export const HOLDERS = ['MSFT', '9984', 'AMZN', 'NVDA'] as const;
type Ticker = typeof PATHS[number]['ticker'];
type Holder = typeof HOLDERS[number];

type Copy = {
  title: string; h1: string; link: string; desc: string; topT: string; top: string; topSub: string; topP: string;
  pathT: string; company: string; wait: string; days: (n: number) => string; names: Record<Ticker | 'openai', string>;
  path: (p: typeof PATHS[number]) => string; openaiPath: string; openaiWait: string; pathNote: string;
  ownT: string; own: string; holders: Record<Holder, [string, string, string]>; ownNote: string;
  faq: [string, string][]; source: string; why: string;
};
const D = (d: string, l: Loc) => longDate(d, l);
const [A, S] = PATHS, a = daysBetween(A.filed, A.traded), s = daysBetween(S.filed, S.traded), aAll = daysBetween(A.confidential, A.traded), sAll = daysBetween(S.confidential, S.traded);

export const OPENAI_COPY: Record<Loc, Copy> = {
  en: {
    title: 'OpenAI IPO Date: Is It Set for 2027? Status and Stock Symbol',
    h1: 'OpenAI IPO date', link: 'OpenAI IPO date and status',
    desc: 'OpenAI has not set an IPO date. See what is confirmed, how long SpaceX and Anthropic took to list, and which public companies own part of OpenAI.',
    topT: 'First trading day', top: 'Not set', topSub: `No public IPO filing as of ${D(OPENAI_CHECKED, 'en')}`,
    topP: 'OpenAI has sent the SEC a confidential draft and says it has not decided on timing. The Financial Times reported in December 2026 that it is aiming for the first half of 2027.',
    pathT: 'How long SpaceX and Anthropic took', company: 'Company', wait: 'Filing to trade', days: n => `${n} days`,
    names: { ANT: 'Anthropic (ANT)', SPCX: 'SpaceX (SPCX)', openai: 'OpenAI' },
    path: p => `Confidential draft ${D(p.confidential, 'en')}, public filing ${D(p.filed, 'en')}, first trade ${D(p.traded, 'en')}`,
    openaiPath: `Confidential draft announced ${D(OPENAI_ANNOUNCED, 'en')}. No public filing yet.`, openaiWait: 'Waiting',
    pathNote: 'Days are counted from the public filing to the first trade. The public filing, called an S-1, is the next step to watch. OpenAI may take more or less time than these two did.',
    ownT: 'Public companies that own part of OpenAI', own: 'Stake',
    holders: {
      MSFT: ['Microsoft (MSFT)', 'About 24%', 'As of September 30, 2026'], '9984': ['SoftBank Group (Tokyo: 9984)', 'About 13%', 'As of October 1, 2026'],
      AMZN: ['Amazon (AMZN)', 'Up to $50B', '$35B of it depends on conditions'], NVDA: ['Nvidia (NVDA)', '$30B', 'Announced February 2026'],
    },
    ownNote: 'These stocks also move for many reasons other than OpenAI. Buying them is not the same as owning OpenAI.',
    faq: [
      ['When is the OpenAI IPO?', 'There is no date. OpenAI announced a confidential draft filing in June 2026 and said it may be a while. The first half of 2027 is a press report, not a company announcement.'],
      ['What is the OpenAI stock symbol?', 'OpenAI has not announced a ticker or an exchange. Any symbol you see today is a guess.'],
      ['Can I buy OpenAI stock now?', 'Not on a stock exchange, because OpenAI is still private. When Robinhood offered “OpenAI tokens” in July 2025, OpenAI said they were not its shares.'],
      ['What is OpenAI worth?', 'Bloomberg and Reuters reported in November 2026 that OpenAI raised about $11 billion at a value of $1.25 trillion. In March 2026 it was $852 billion. The IPO price has not been set.'],
      ['What happens before the first trade?', `The full S-1 becomes public, then the company meets investors and sets a price. Anthropic began trading ${a} days after its public filing, and SpaceX ${s} days after. From the confidential draft, they took ${aAll} and ${sAll} days.`],
    ],
    source: `Filing dates come from the SEC’s filing lists, checked on ${D(OPENAI_CHECKED, 'en')}. Stakes come from SoftBank’s October 1 notice and published summaries of Microsoft’s quarterly report. We read the Financial Times report through other outlets that quoted it.`,
    why: 'Why Microsoft (MSFT) stock is moving',
  },
  ko: {
    title: '오픈AI 상장일은 언제? 2027년 상장 일정·티커와 지분 보유 기업',
    h1: '오픈AI 상장일', link: '오픈AI 상장일과 진행 상황',
    desc: '오픈AI 상장일은 아직 정해지지 않았습니다. 확인된 사실과 스페이스X·앤트로픽이 상장까지 걸린 기간, 오픈AI 지분을 가진 상장사를 정리했습니다.',
    topT: '첫 거래일', top: '미정', topSub: `${D(OPENAI_CHECKED, 'ko')} 기준 공개 상장 신고서 없음`,
    topP: '오픈AI는 미국 증권거래위원회(SEC)에 비공개 신고서 초안을 냈고, 상장 시기는 정하지 않았다고 밝혔습니다. 파이낸셜타임스는 2026년 12월에 오픈AI가 2027년 상반기를 목표로 한다고 보도했습니다.',
    pathT: '스페이스X와 앤트로픽은 얼마나 걸렸나', company: '회사', wait: '첫 거래까지', days: n => `${n}일`,
    names: { ANT: '앤트로픽(ANT)', SPCX: '스페이스X(SPCX)', openai: '오픈AI' },
    path: p => `비공개 초안 ${D(p.confidential, 'ko')}, 공개 신고서 ${D(p.filed, 'ko')}, 첫 거래 ${D(p.traded, 'ko')}`,
    openaiPath: `비공개 초안 제출을 ${D(OPENAI_ANNOUNCED, 'ko')}에 발표했습니다. 공개 신고서는 아직 없습니다.`, openaiWait: '대기 중',
    pathNote: '일수는 공개 신고서를 낸 날부터 첫 거래일까지입니다. 다음에 볼 신호는 S-1이라고 부르는 공개 신고서입니다. 오픈AI는 두 회사보다 더 걸릴 수도, 덜 걸릴 수도 있습니다.',
    ownT: '오픈AI 지분을 가진 상장사', own: '지분 또는 투자액',
    holders: {
      MSFT: ['마이크로소프트(MSFT)', '약 24%', '2026년 9월 30일 기준'], '9984': ['소프트뱅크그룹(도쿄 9984)', '약 13%', '2026년 10월 1일 기준'],
      AMZN: ['아마존(AMZN)', '최대 500억 달러', '이 가운데 350억 달러는 조건부'], NVDA: ['엔비디아(NVDA)', '300억 달러', '2026년 2월 발표'],
    },
    ownNote: '이 주식들은 오픈AI 말고도 여러 이유로 움직입니다. 이 주식을 사는 것과 오픈AI 주식을 갖는 것은 다릅니다.',
    faq: [
      ['오픈AI 상장일은 언제인가요?', '정해진 날짜가 없습니다. 오픈AI는 2026년 6월에 비공개 초안 제출을 알리면서 시간이 걸릴 수 있다고 했습니다. 2027년 상반기는 언론 보도이며 회사가 발표한 일정이 아닙니다.'],
      ['오픈AI 티커(주식 이름)는 무엇인가요?', '오픈AI는 티커와 상장할 거래소를 발표하지 않았습니다. 지금 보이는 티커는 모두 추측입니다.'],
      ['오픈AI 주식을 지금 살 수 있나요?', '아직 비상장이라 증권거래소에서는 살 수 없습니다. 2025년 7월 로빈후드가 ‘오픈AI 토큰’을 내놓았을 때 오픈AI는 회사 주식이 아니라고 밝혔습니다.'],
      ['오픈AI 기업가치는 얼마인가요?', '블룸버그와 로이터는 2026년 11월에 오픈AI가 기업가치 1조 2,500억 달러로 약 110억 달러를 투자받았다고 보도했습니다. 2026년 3월에는 8,520억 달러였습니다. 공모가는 정해지지 않았습니다.'],
      ['첫 거래 전에 어떤 일이 있나요?', `S-1 전체가 공개되고, 회사가 투자자를 만난 뒤 공모가를 정합니다. 공개 신고서를 낸 뒤 앤트로픽은 ${a}일, 스페이스X는 ${s}일 만에 거래를 시작했습니다. 비공개 초안부터는 각각 ${aAll}일과 ${sAll}일이 걸렸습니다.`],
    ],
    source: `신고서 날짜는 ${D(OPENAI_CHECKED, 'ko')}에 SEC 제출 목록에서 확인했습니다. 지분은 소프트뱅크의 10월 1일 공시와 마이크로소프트 분기 보고서를 정리한 자료에서 가져왔습니다. 파이낸셜타임스 보도는 이를 인용한 다른 매체로 확인했습니다.`,
    why: '마이크로소프트(MSFT) 주가가 움직인 이유',
  },
  ja: {
    title: 'OpenAIの上場はいつ？2027年の見通しとティッカー、大株主',
    h1: 'OpenAIの上場日', link: 'OpenAIの上場日と進み具合',
    desc: 'OpenAIの上場日はまだ決まっていません。確認できた事実、スペースXとアンソロピックが上場までにかかった日数、OpenAIに出資する上場企業をまとめました。',
    topT: '取引開始日', top: '未定', topSub: `${D(OPENAI_CHECKED, 'ja')}時点で公開の上場申請書なし`,
    topP: 'OpenAIは米証券取引委員会（SEC）に申請書の草案を非公開で提出し、上場の時期は決めていないと説明しています。フィナンシャル・タイムズは2026年12月、2027年前半の上場を目指していると報じました。',
    pathT: 'スペースXとアンソロピックは何日かかったか', company: '会社', wait: '取引開始まで', days: n => `${n}日`,
    names: { ANT: 'アンソロピック(ANT)', SPCX: 'スペースX(SPCX)', openai: 'OpenAI' },
    path: p => `非公開の草案 ${D(p.confidential, 'ja')}、公開申請 ${D(p.filed, 'ja')}、取引開始 ${D(p.traded, 'ja')}`,
    openaiPath: `非公開での草案提出を${D(OPENAI_ANNOUNCED, 'ja')}に発表しました。公開申請はまだありません。`, openaiWait: '待機中',
    pathNote: '日数は公開申請から取引開始までです。次の合図は、S-1と呼ばれる公開の申請書です。OpenAIの日数は、この2社より長くも短くもなり得ます。',
    ownT: 'OpenAIに出資する上場企業', own: '持分または投資額',
    holders: {
      MSFT: ['マイクロソフト(MSFT)', '約24%', '2026年9月30日時点'], '9984': ['ソフトバンクグループ(9984)', '約13%', '2026年10月1日時点'],
      AMZN: ['アマゾン(AMZN)', '最大500億ドル', 'うち350億ドルは条件付き'], NVDA: ['エヌビディア(NVDA)', '300億ドル', '2026年2月に発表'],
    },
    ownNote: 'これらの株価はOpenAI以外の理由でも動きます。これらの株を買うことは、OpenAIの株を持つこととは違います。',
    faq: [
      ['OpenAIの上場はいつですか？', '日付は決まっていません。OpenAIは2026年6月に非公開での草案提出を発表し、時間がかかるかもしれないと説明しました。2027年前半という時期は報道によるもので、会社の発表ではありません。'],
      ['OpenAIのティッカーは何ですか？', 'OpenAIはティッカーも上場先の取引所も発表していません。いま見かけるティッカーは推測です。'],
      ['OpenAIの株は今買えますか？', '未上場のため、証券取引所では買えません。2025年7月にロビンフッドが「OpenAIトークン」を提供した際、OpenAIは自社の株式ではないと説明しました。'],
      ['OpenAIの企業価値はいくらですか？', 'ブルームバーグとロイターは2026年11月、OpenAIが企業価値1兆2,500億ドルで約110億ドルを調達したと報じました。2026年3月は8,520億ドルでした。公開価格は決まっていません。'],
      ['取引開始までに何がありますか？', `S-1の全文が公開され、会社が投資家に説明したあと、公開価格を決めます。公開申請から取引開始まで、アンソロピックは${a}日、スペースXは${s}日でした。非公開の草案からは、それぞれ${aAll}日と${sAll}日です。`],
    ],
    source: `申請書の日付は${D(OPENAI_CHECKED, 'ja')}にSECの提出一覧で確認しました。持分はソフトバンクグループの10月1日の開示と、マイクロソフトの四半期報告書をまとめた資料によります。フィナンシャル・タイムズの報道は、引用した別の媒体で確認しました。`,
    why: 'マイクロソフト(MSFT)の株価が動いた理由',
  },
};
