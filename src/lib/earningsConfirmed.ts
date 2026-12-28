// ============================================================================
// «회사가 공지한 실적 발표일» 확인 목록 + 캘린더 출구 덮기 (2026-10-08)
//
// ★ 왜 있나 — 실적 캘린더 원천(FMP stable/earnings-calendar)은 «확정/추정» 구분이 없다.
//   · 필드는 symbol·date·epsActual·epsEstimated·revenueActual·revenueEstimated·lastUpdated 뿐이다.
//     lastUpdated 는 하루 한 번 전 행에 같은 날짜로 찍혀(10/7 실측: 대형주 32종목 전부 2026-10-07) 신호가 못 된다.
//   · FMP 의 «확정 일정» 엔드포인트는 우리 요금제 밖이다(10/8 실측: stable/earning-calendar-confirmed·earnings-calendar-confirmed 404,
//     api/v3·v4/earning-calendar-confirmed 403 «Legacy Endpoint … 2025-08-31 이전 가입자만»).
//   · Finnhub 도 구분 필드가 없고 틀린다(TSLA 10/20 — 회사 공지는 10/21).
//   그래서 회사가 날짜를 공지해도 FMP 가 며칠 늦게 따라오거나(Tesla: 10/2 공지 → FMP 는 10/7 에야 10/21 로, 그 사이 추정 10/28 이 6시간 캐시에 남았다),
//   끝까지 추정에 머문다(10/7 실측: AAPL 10/29 → 회사 공지 11/2 · INTC 10/22 → 10/29 · NEE 10/27 → 10/21 · DD 11/5 → 11/3 —
//   AAPL·INTC 는 FMP 와 Finnhub 가 «같은 틀린 날짜»라 두 벤더 대조로는 못 잡는다).
//
// ★ 방식 — 회사가 공지한 날짜를 이 파일에 근거(URL)·확인 시각과 함께 적고, 캘린더를 내보내는 «출구»에서 FMP 행을 덮는다.
//   · 덮을 곳은 services/earningsCalendarService.getMarketEarningsCalendar 한 곳 — Command·Intel·웹 티커·랭킹·내 종목·실적 캘린더가 모두 이 출구를 읽는다.
//     캐시 키·TTL·벤더 호출은 그대로다(출구에서만 입히므로 6시간 캐시에 남은 옛 값도 배포 즉시 고쳐진다).
//   · 목록에 없는 종목·목록의 날짜가 지난 항목은 건드리지 않는다(FMP 값 그대로).
//   · «확정이 아닌 날짜»는 숨기지 않는다 — 행은 그대로 두고 dateStatus:'est' 표식만 단다(화면은 «예정» 작은 칩). 표식은 «우리가 확인해서 아직
//     공지가 없다고 본 종목»(PENDING_EARNINGS)에만 달고 until 이 지나면 저절로 사라진다(목록을 안 고쳐도 틀린 표식이 남지 않게).
//   · 근거 없는 날짜는 넣지 않는다 — sourceUrl 은 회사 공지 원문(8-K·보도자료·IR 페이지) 또는 그 사본, quote 는 원문에서 그대로 옮긴 문장.
//
// ★ 갱신 — 회사가 날짜를 공지하면 CONFIRMED_EARNINGS 에 한 줄 추가, 공지 전 종목은 PENDING_EARNINGS. 날짜가 지난 항목은 그대로 둬도 된다(출구가 무시).
//   근거가 아직 열리는지는 `node scripts/check-earnings-confirmed.mjs`(원문을 열어 quote 를 찾는다), 운영 캘린더와의 어긋남은 같은 스크립트의 --live.
//
// 순수 함수만 둔다(서버·시험 공용). 비밀값 금지 — 이 저장소는 공개다.
// ============================================================================

import { daysBetweenYmd } from './marketCalendar';
import { normalizeDateStatus, type DateStatus } from './earningsDateStatus';

export { normalizeDateStatus, type DateStatus };

/** 'amc' 장 마감 후 · 'bmo' 장 시작 전 · '' 공지에 구분이 없음(그땐 FMP/Finnhub 가 채운 시각을 그대로 둔다) */
export type ConfirmedHour = 'amc' | 'bmo' | '';
export type ConfirmedSourceKind =
  | 'sec-8k'       // SEC 제출 문서(8-K 와 첨부)
  | 'company-pr'   // 회사 보도자료(Business Wire·PR Newswire·GlobeNewswire — 회사 IR 사이트 사본 포함)
  | 'ir-site'      // 회사 IR 페이지·이벤트 목록
  | 'ir-feed'      // 회사 IR 사이트의 이벤트·보도자료 피드(Q4 IR 플랫폼 JSON)
  | 'news-citing-ir'; // 회사 IR 공지를 인용한 보도(IR 원문이 기계 판독 불가일 때 — 근거가 한 단계 약하다)

export interface ConfirmedEarnings {
  ticker: string;
  /** 회사가 공지한 «결과 발표일» — 미국 동부(ET) 날짜 */
  date: string;
  hour: ConfirmedHour;
  /**
   * 회사 공지에 «결과 공개 시각»이 적혀 있을 때만(미국 동부 ET, 'HH:MM'). 실적 주간 페이지·오늘 볼 것·실적 알림이 «발표(뉴욕·한국)» 시각으로 그대로 보인다.
   * 실적 통화·웹캐스트 시각은 여기 넣지 않는다(callEtTime) — 10/18 관문 10181603: AMZN 통화 17:00 이 발표 시각으로 표시됐다. 모르면 비운다(지어내지 않는다 — 화면은 장전/장후 표기).
   */
  etTime?: string;
  /** 공지가 밝힌 실적 «통화» 시작 시각(ET, 'HH:MM') — 기록용. 발표 시각으로 쓰지 않는다(화면 소비처 없음) */
  callEtTime?: string;
  sourceKind: ConfirmedSourceKind;
  /** 공지 원문(또는 그 사본) 주소 — https 만 */
  sourceUrl: string;
  /** sourceUrl 이 사람용 페이지라 기계가 못 읽을 때(스크립트 렌더·봇 차단) 원문을 읽을 수 있는 주소(IR 피드 등). 없으면 sourceUrl */
  checkUrl?: string;
  /** 회사가 공지한 날(YYYY-MM-DD). 모르면 '' */
  announcedOn: string;
  /** 우리가 원문을 열어 확인한 시각(ISO·UTC) */
  verifiedAt: string;
  /** 원문에서 그대로 옮긴 문장(날짜가 들어 있는 부분) — scripts/check-earnings-confirmed.mjs 가 원문에서 이 글자를 찾는다 */
  quote: string;
  /** 사람이 읽는 메모(근거의 한계 등) */
  note?: string;
}

/** «확인했으나 회사가 아직 공지하지 않음» — 화면에 «예정» 표식만 단다(날짜는 FMP 그대로) */
export interface PendingEarnings {
  ticker: string;
  checkedAt: string;
  /** 이 날짜(ET, 포함)까지만 표식을 단다 — 지나면 표식이 사라진다 */
  until: string;
  note?: string;
}

/**
 * 회사가 공지한 일정 — 2026-10-07 확인(운영 세션 요청: 대형주 30 + 실측에서 FMP 가 틀린 종목).
 * 2026-11-03 갱신(TRACKER T55 — 10/18 이후 목록이 안 늘어 채점표·영수증·실적 반응 크론이 10/26 주·11/2 주에 대상 0):
 *   · 지난 발표(10/26~11/3): 실제 실적 보도자료(SEC 8-K/6-K 첨부 99) 원문 — 시각(bmo/amc)은 EDGAR 접수 시각(ET)으로 판정.
 *   · 다가올 발표(11/3 장후~11/12): 회사 일정 공지 보도자료(원문 또는 Business Wire·PR Newswire·GlobeNewswire 사본).
 *   · 공통 캘린더 유니버스 안의 종목만(유니버스 밖 SHOP·APO 등은 earningsCalendarOnly.ts).
 * 2026-11-09 추가(TRACKER T55 재점검 — 앞으로 10일 안 발표인데 표식 없던 종목): CEG·OXY·DIS·HD·NVDA·PANW·TJX 회사 일정 공지 원문. LOW 는 IR 일정에 «tentative» 뿐이라 넣지 않았다.
 * 2026-11-26 추가(11/9 이후 갱신이 없어 11/20~ 발표 종목이 0 — 채점표·실적 반응 크론·실적 결과 알림이 11/23 주에 대상 0):
 *   · 지난 발표(11/18~11/25): LOW·CRWD·ZS·SYM·DELL·WDAY·DE — 실적 보도자료(8-K 첨부 99.1) 원문, 시각은 EDGAR 접수 시각(ET)·원문 공개 시각.
 *   · 다가올 발표(12/1~12/17): MDB·MRVL·OKTA·CRM·SNOW·PATH·S·AVGO·PL·MU·NKE — 회사 일정 공지(원문 또는 사본).
 *   · 넣지 않은 것: ORCL(회계 2분기 일정 공지 아직 없음) · AI(C3.ai — IR 원문 403, 기계 판독 사본 못 찾음). 목록이 다시 마르면 /api/cron/earnings-actuals 가 경보를 남긴다(listRunway).
 * 2026-12-24: ORCL 12/14(일정 공지)·MU 12/17(실적 보도자료 공개 시각) 장 마감 후 확인.
 * 티커 알파벳순으로 둔다(찾기 쉽게). 한 종목 한 항목(다음 분기 공지가 나오면 그 줄을 바꾼다).
 */
export const CONFIRMED_EARNINGS: ConfirmedEarnings[] = [
  {
    ticker: 'AAPL', date: '2026-11-02', hour: 'amc', sourceKind: 'news-citing-ir', announcedOn: '2026-10-06', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.macrumors.com/2026/10/06/apple-q4-2026-earnings-nov-2/',
    quote: 'Apple plans to announce its earnings for the fourth fiscal quarter of 2026 on Monday, November 2',
    note: 'Apple IR 페이지(investor.apple.com)의 공지를 MacRumors·iClarified(10/6)가 인용 — IR 페이지는 스크립트 렌더라 기계 판독 불가. 결과 1:30pm PT(=4:30pm ET)·통화 2:00pm PT. Wall Street Horizon CONFIRMED 11/02. FMP·Finnhub 는 추정 10/29.',
  },
  {
    ticker: 'ABBV', date: '2026-10-30', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-10-01', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/abbvie-to-host-third-quarter-2026-earnings-conference-call-302895088.html',
    checkUrl: 'https://finance.yahoo.com/markets/stocks/articles/abbvie-host-third-quarter-2026-120000298.html',
    quote: 'will announce its third-quarter 2026 financial results on Friday, October 30, 2026, before the market opens',
    note: 'PR Newswire 2026-10-01.',
  },
  {
    ticker: 'AEP', date: '2026-10-28', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/4904/000000490426000069/a3q20268kpressreleaseex991.htm',
    quote: 'October 28, 2026 - American Electric Power',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 06:59 EDT → 장 시작 전.',
  },
  {
    ticker: 'AFRM', date: '2026-11-05', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-05', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/398879/affirm-to-announce-first-quarter-fiscal-year-2027-results-on-november-5-2026',
    quote: 'on Thursday, November 5, 2026, after market close',
    note: 'Business Wire 사본. 통화 2:00pm PT(=5:00pm ET).',
  },
  {
    ticker: 'AMAT', date: '2026-11-12', hour: '', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-22', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/406307/applied-materials-to-report-fourth-quarter-and-fiscal-2026-results-on-nov-12-2026',
    quote: 'earnings conference call on Thursday, Nov. 12, 2026, at 4:30 p.m. ET / 1:30 p.m. PT',
    note: 'GlobeNewswire 사본(IR 원문은 봇 차단). 결과 공개 시각 미공지 — 통화 4:30pm ET 뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'AMD', date: '2026-11-03', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://ir.amd.com/news-events/press-releases/detail/1300/amd-to-report-fiscal-third-quarter-2026-financial-results',
    quote: 'will report fiscal third quarter 2026 financial results on Tuesday, Nov. 3, 2026, after the market close',
  },
  {
    ticker: 'AMGN', date: '2026-11-03', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/410680/amgen-announces-webcast-of-2026-third-quarter-financial-results',
    quote: 'will report its third quarter 2026 financial results on Tuesday, November 3, 2026, after the close of the U.S. financial markets',
    note: '보도자료 사본(IR 원문은 봇 차단). 통화 4:30pm ET.',
  },
  {
    ticker: 'AMT', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1053507/000105350726000154/pressreleaseq32026.htm',
    quote: 'Boston, Massachusetts - October 27, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 07:03 EDT → 장 시작 전.',
  },
  {
    ticker: 'AMZN', date: '2026-10-29', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-15', verifiedAt: '2026-10-18T00:23:40Z',
    sourceUrl: 'https://press.aboutamazon.com/2026/10/amazon-com-to-webcast-third-quarter-2026-financial-results-conference-call',
    quote: 'Thursday, October 29, 2026, at 2:00 p.m. PT/5:00 p.m. ET.',
    note: '회사 공식 발표는 실적 통화 시각(callEtTime)만 밝힘 — 결과 공개 분 단위 시각은 미공지라 etTime 은 비운다(화면은 장후 표기).',
  },
  {
    ticker: 'APD', date: '2026-11-05', hour: '', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/399245/air-products-to-broadcast-fiscal-2026-fourth-quarter-earnings-teleconference-on-november-5-2026',
    quote: 'will hold a conference call to discuss its fiscal 2026 fourth quarter financial results on Thursday, November 5, 2026 at 8:00 a.m. ET',
    note: 'PR Newswire 사본. 공지는 통화 시각만 — 결과 공개 시각 구분이 없어 hour 는 비운다.',
  },
  {
    ticker: 'ARM', date: '2026-11-04', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-05', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://newsroom.arm.com/news/arm-announces-earnings-release-date-for-second-quarter-fiscal-year-ending-2027',
    quote: 'will report financial results for the second quarter of fiscal year 2027 on Wednesday, Nov. 4, 2026, after market close',
    note: 'Arm 뉴스룸 원문. 통화 14:00 PT(17:00 ET).',
  },
  {
    ticker: 'ASML', date: '2026-10-14', hour: 'bmo', etTime: '01:00', sourceKind: 'ir-site', announcedOn: '', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://investor.asml.com/financial-events',
    checkUrl: 'https://www.sec.gov/Archives/edgar/data/937966/000162828026011377/asml-2025xannualxreportx.htm',
    quote: 'October 14, 2026 Announcement of third-quarter results for 2026',
    note: 'ASML 2025 연차보고서(SEC 6-K 첨부) 재무 일정표 «Announcement of third-quarter results for 2026». ASML IR 는 07:00 CET(=01:00 ET) 배포 — 미국 장 시작 전. 미국 ADR 옵션 기준.',
  },
  {
    ticker: 'ASTS', date: '2026-11-09', hour: '', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-26', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/408301/ast-spacemobile-to-host-third-quarter-2026-business-update-call-on-november-9-2026',
    quote: 'on Monday, November 9 at 5:00 p.m. (Eastern Time)',
    note: 'Business Wire 사본. «business update call» — 결과 공개 시각 미공지 — 통화 5:00pm ET 뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'AVGO', date: '2026-12-09', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-09', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://investors.broadcom.com/news-releases/news-release-details/broadcom-inc-announce-fourth-quarter-and-fiscal-year-2026',
    checkUrl: 'https://finviz.com/news/418980/broadcom-inc-to-announce-fourth-quarter-and-fiscal-year-2026-financial-results-on-wednesday-december-9-2026',
    quote: 'on Wednesday, December 9, 2026 after the close of the U.S. trading session',
    note: 'PR Newswire 2026-11-09(IR 원문은 봇 차단 403 — 확인은 finviz 사본). 통화 2:00pm PT(=5:00pm ET).',
  },
  {
    ticker: 'AXON', date: '2026-11-05', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-22', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/406748/axon-to-release-third-quarter-2026-earnings-on-november-5-2026',
    quote: 'will report third quarter 2026 financial results after the market closes on November 5, 2026',
    note: 'PR Newswire 사본. 웨비나 5:00pm ET.',
  },
  {
    ticker: 'AXP', date: '2027-01-29', hour: 'bmo', etTime: '07:00', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://finviz.com/news/435025/american-express-plans-live-audio-webcast-of-fourth-quarter-and-full-year-2026-earnings-conference-call',
    quote: 'earnings conference call at 8:30 a.m. (ET) on Friday, January 29, 2027',
    note: 'Business Wire 2026-12-17 사본. 결과 약 7:00am ET.',
  },
  {
    ticker: 'BA', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/12927/000162828026067411/a202609sep308kprex991.htm',
    quote: 'October 27, 2026 - The Boeing Company',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 07:30 EDT → 장 시작 전.',
  },
  {
    ticker: 'BAC', date: '2026-10-14', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-09-30', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://newsroom.bankofamerica.com/content/newsroom/press-releases/2026/09/bank-of-america-to-report-third-quarter-2026-financial-results-a.html',
    checkUrl: 'https://www.webull.com/news/15667447222240256',
    quote: 'will report its third quarter 2026 financial results on Wednesday, October 14',
    note: '뉴스룸이 11/3 기준 스크립트 렌더로 바뀌어 기계 판독 불가 — 같은 보도자료 사본(webull)으로 확인. 결과 약 6:45am ET·통화 8:30am ET.',
  },
  {
    ticker: 'BAC', date: '2027-01-15', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-03-19', verifiedAt: '2026-12-25T01:46:00Z',
    sourceUrl: 'https://newsroom.bankofamerica.com/content/newsroom/press-releases/2026/03/bank-of-america-announces-fourth-quarter-2026-and-quarterly-2027.html',
    checkUrl: 'https://investingnews.com/bank-of-america-announces-fourth-quarter-2026-and-quarterly-2027-financial-reporting-dates/',
    quote: 'Fourth quarter 2026 – Friday, January 15, 2027',
    note: 'Bank of America 보도자료 2026-03-19(뉴스룸은 스크립트 렌더라 사본으로 확인). 결과는 통상 약 6:45am ET.',
  },
  {
    ticker: 'BKNG', date: '2026-11-03', hour: 'amc', etTime: '16:00', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/399343/booking-holdings-to-webcast-third-quarter-2026-financial-results-on-november-3',
    quote: 'at approximately 4:00 p.m. ET on Tuesday, November 3',
    note: 'PR Newswire 사본. 결과 약 4:00pm ET 게시, 통화 4:30pm ET.',
  },
  {
    ticker: 'BLK', date: '2026-10-14', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-09-30', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://finviz.com/news/397218/blackrock-to-report-third-quarter-2026-earnings-on-october-14th',
    quote: 'will report third quarter 2026 earnings prior to the opening of the New York Stock Exchange on Wednesday, October 14',
    note: 'Business Wire 2026-09-30 «BlackRock to Report Third Quarter 2026 Earnings on October 14th» 의 사본(원문 IR 사이트는 봇 차단). 투자자 통화 7:30am ET.',
  },
  {
    ticker: 'C', date: '2026-10-13', hour: 'bmo', etTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-10-02', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://www.citigroup.com/global/news/press-release/2026/citi-third-quarter-2026-earnings-call',
    quote: 'will issue its third quarter 2026 results via press release at approximately 8 a.m. (ET) on Tuesday, October 13, 2026',
    note: 'Citigroup 보도자료 2026-10-02. 웹캐스트·통화 11am ET.',
  },
  {
    ticker: 'C', date: '2027-01-14', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2025-09-12', verifiedAt: '2026-12-18T11:30:00Z',
    sourceUrl: 'https://www.citigroup.com/global/news/press-release/2025/citi-third-fourth-quarter-2025-and-2026-earnings-calls',
    quote: '4Q26 – Thursday, January 14, 2027',
    note: 'Citigroup 보도자료 2025-09-12 «2025·2026 분기 실적은 보도자료로 약 8 a.m. (ET)» · 통화 약 11am ET. 12/18 FMP 가 amc 로 잘못 줘 앱 «종목 1개 무료» 카드·캘린더가 장 마감 후로 표시 — 덮기.',
  },
  {
    ticker: 'CAT', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/18230/000001823026000052/ex991toformcat3q2026earnin.htm',
    quote: 'Oct. 29, 2026 - Caterpillar Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 06:33 EDT → 장 시작 전.',
  },
  {
    ticker: 'CCJ', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1009001/000119312526439858/d106072dex991.htm',
    quote: 'October 30, 2026 Cameco (TSX: CCO; NYSE: CCJ) today reported its consolidated financial',
    note: '실적 보도자료(6-K 첨부 99.1) 원문 — EDGAR 접수 2026-10-30 06:57 EDT → 장 시작 전.',
  },
  {
    ticker: 'CEG', date: '2026-11-09', hour: 'bmo', callEtTime: '09:00', sourceKind: 'sec-8k', announcedOn: '2026-11-09', verifiedAt: '2026-11-09T12:30:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1868275/000186827526000116/ceg-20261109991.htm',
    quote: 'CONSTELLATION REPORTS THIRD QUARTER 2026 RESULTS',
    note: '실적 보도자료(8-K Item 2.02 첨부 99.1) 원문 — EDGAR 접수 2026-11-09 06:53 EST → 장 시작 전. 일정 공지(10/9 IR 이벤트 페이지 «Monday, November 9, 2026, at 9:00 AM ET» 통화)는 통화 시각만이라 hour 를 비워 두었다가 8-K 접수 시각으로 채움.',
  },
  {
    ticker: 'CHTR', date: '2026-11-06', hour: 'bmo', etTime: '07:00', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-10-07', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/399994/charter-to-hold-webcast-to-discuss-third-quarter-2026-financial-and-operating-results',
    quote: 'A press release reporting such results will be issued at 7:00 a.m. ET on November 6',
    note: 'PR Newswire 사본. 웹캐스트 8:30am ET.',
  },
  {
    ticker: 'CHTR', date: '2027-01-29', hour: 'bmo', etTime: '07:00', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-15', verifiedAt: '2026-12-25T03:37:00Z',
    sourceUrl: 'https://corporate.charter.com/newsroom/charter-to-hold-webcast-to-discuss-fourth-quarter-and-full-year-2026-financial-and-operating-results',
    quote: 'will host a webcast on Friday, January 29, 2027 at 8:30 a.m. Eastern Time (ET)',
    note: 'Charter 보도자료 2026-12-15 — 결과 7:00am ET.',
  },
  {
    ticker: 'CL', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/21665/000002166526000047/q32026pressreleasetables.htm',
    quote: 'New York, New York, October 30, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-30 07:56 EDT → 장 시작 전.',
  },
  {
    ticker: 'CMCSA', date: '2027-01-28', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://finviz.com/news/434986/comcast-to-host-fourth-quarter-and-full-year-2026-earnings-conference-call',
    quote: 'full year 2026 on Thursday, January 28, 2027, at 8:30 a.m. Eastern Time',
    note: 'Business Wire 2026-12-17 사본. 결과는 통화 당일 아침 먼저 공개(시각 미공지).',
  },
  {
    ticker: 'COIN', date: '2026-10-29', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1679788/000167978826000121/q326earningsdeck_vsec.htm',
    quote: 'Form 10-Q for the quarter ended September 30, 2026 filed with the SEC on October 29, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 16:09 EDT → 장 마감 후. 첨부는 실적 자료(deck) — 인용문은 같은 날 10-Q 제출 문장. 보도자료에 통화 시각이 없다 — 장후 판정은 접수 시각(정규장 마감 직후)과 머리 날짜 일치만이 근거.',
  },
  {
    ticker: 'COP', date: '2026-11-05', hour: 'bmo', callEtTime: '12:00', sourceKind: 'company-pr', announcedOn: '2026-09-24', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/395338/conocophillips-to-hold-third-quarter-earnings-conference-call-on-thursday-nov-5',
    quote: 'financial and operating results will be released before the market opens on Nov. 5',
    note: 'Business Wire 사본. 통화 12:00pm ET.',
  },
  {
    ticker: 'COST', date: '2026-12-10', hour: 'amc', sourceKind: 'ir-feed', announcedOn: '', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://investor.costco.com/events-and-presentations',
    checkUrl: 'https://investor.costco.com/feed/Event.svc/GetEventList?LanguageId=1&bodyType=0&eventDateFilter=1&pageSize=15&pageNumber=0&tagList=&includeTags=true&year=-1&excludeSelection=1',
    quote: '12/10/2026 13:15:00',
    note: 'Costco IR 이벤트 피드의 예정 이벤트: «Q1 2027 Earnings Results» 12/10/2026 13:15 PT · «Q1 2027 Earnings Call» 14:00 PT. 13:15 PT = 4:15pm ET.',
  },
  {
    ticker: 'CRM', date: '2026-12-02', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-10', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://investor.salesforce.com/news/news-details/2026/Salesforce-Announces-Date-of-Third-Quarter-Fiscal-2027-Earnings-Release-and-Webcast/default.aspx',
    checkUrl: 'https://finviz.com/news/420648/salesforce-announces-date-of-third-quarter-fiscal-2027-earnings-release-and-webcast',
    quote: 'will be released on Wednesday, December 2, 2026, after the close of the market',
    note: 'Business Wire 2026-11-10(IR 원문 403 — 확인은 finviz 사본). 통화 5:00pm ET.',
  },
  {
    ticker: 'CRWD', date: '2026-11-23', hour: 'bmo', callEtTime: '08:00', sourceKind: 'sec-8k', announcedOn: '2026-11-23', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1535527/000153552726000035/crwd-20261123xex991.htm',
    quote: 'originally scheduled for December 1, 2026, has been cancelled',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-23 06:04 EST → 장 시작 전. 원래 12/1 예정이던 발표를 Zscaler 인수 발표와 함께 11/23 로 앞당겼다(통화 8:00am ET).',
  },
  {
    ticker: 'CVX', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/93410/000009341026000196/a09302026ex9918-k.htm',
    quote: 'October 30, 2026 - Chevron Corporation',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-30 06:16 EDT → 장 시작 전. 10/1 Business Wire 공지(통화 11:00am ET)는 결과 공개 시각을 밝히지 않아 hour 를 비웠었다 — 11/3 실제 보도자료 접수 시각으로 장전 확인.',
  },
  {
    ticker: 'D', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/715957/000119312526439883/d-ex99.htm',
    quote: 'NEWS RELEASE October 30, 2026 Dominion Energy Announces Third-Quarter 2026 Results',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-30 07:31 EDT → 장 시작 전.',
  },
  {
    ticker: 'DD', date: '2026-11-03', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/dupont-schedules-third-quarter-2026-earnings-conference-call-302898734.html',
    checkUrl: 'https://finance.yahoo.com/markets/stocks/articles/dupont-schedules-third-quarter-2026-110000725.html',
    quote: 'will release its third quarter 2026 financial results at 6:00 a.m. ET on Tuesday, November 3, 2026',
    note: 'PR Newswire 2026-10-06. FMP 는 11/05 (틀림).',
  },
  {
    ticker: 'DDOG', date: '2026-11-04', hour: 'bmo', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/402639/datadog-announces-date-of-third-quarter-fiscal-year-2026-earnings-call',
    quote: 'will report its third quarter fiscal year 2026 financial results before the U.S. financial markets open on Wednesday, November 4, 2026',
    note: 'Business Wire 사본. 통화 8:00am ET. 공지일 미확인.',
  },
  {
    ticker: 'DE', date: '2026-11-25', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-25', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/315189/000110465926131741/de-ex99d1.htm',
    quote: 'reported net income of $1.051 billion for the fourth quarter ended November 1, 2026',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-25 06:00 EST → 장 시작 전(8-K 본문: «On Wednesday, November 25, 2026 … issued a press release»).',
  },
  {
    ticker: 'DELL', date: '2026-11-24', hour: 'amc', callEtTime: '16:30', sourceKind: 'sec-8k', announcedOn: '2026-11-24', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1571996/000157199626000050/exhibit991earnings8kq3fy27.htm',
    quote: 'the company will hold a conference call to discuss its performance and financial guidance on Nov. 24',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-24 16:09 EST → 장 마감 후. 통화 3:30pm CST(=4:30pm ET).',
  },
  {
    ticker: 'DIS', date: '2026-11-17', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-10-12', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://finviz.com/news/401354/the-walt-disney-company-executives-to-discuss-fiscal-full-year-and-fourth-quarter-2026-financial-results-via-webcast',
    quote: 'Disney will release results before the opening of regular trading on November 17, 2026',
    note: 'Business Wire 2026-10-12 사본. 웹캐스트 8:30am ET.',
  },
  {
    ticker: 'DUK', date: '2026-11-05', hour: 'bmo', etTime: '07:00', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/399404/duke-energy-to-announce-third-quarter-2026-financial-results-on-nov-5',
    quote: 'will post its third-quarter 2026 financial results at 7 a.m. ET on Thursday, Nov. 5',
    note: 'PR Newswire 사본. 결과 7:00am ET, 통화 10:00am ET.',
  },
  {
    ticker: 'ECL', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/31462/000162828026067418/ecl_ex99x1.htm',
    quote: 'ST. PAUL, Minn., October 27, 2026 CEO Comment',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 08:02 EDT → 장 시작 전.',
  },
  {
    ticker: 'ENPH', date: '2026-10-27', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1463101/000146310126000101/a2026q3exx991pressrelease.htm',
    quote: 'FREMONT, Calif., Oct 27, 2026 - Enphase Energy, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 16:07 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 4:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'EQIX', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1101239/000110123926000178/a991eqix-q326xpr.htm',
    quote: 'October 28, 2026 - Equinix, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:12 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 5:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'ETN', date: '2026-11-03', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-03', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1551182/000155118226000037/etn09302026exhibit99.htm',
    quote: 'November 3, 2026 - Intelligent power management company Eaton Corporation plc',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-03 08:08 EST → 장 시작 전.',
  },
  {
    ticker: 'FCX', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/831259/000083125926000045/a3q2026exhibit991.htm',
    quote: 'for $305 million ($62.69 average cost per share). 1 PHOENIX, AZ, October 27, 2026 - Freeport',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 08:08 EDT → 장 시작 전.',
  },
  {
    ticker: 'FSLR', date: '2026-10-29', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1274494/000127449426000211/ex991pressreleaseq3-2026.htm',
    quote: 'October 29, 2026 - First Solar, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 16:03 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 4:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'FTNT', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1262039/000126203926000024/ftntq3-2026ex991.htm',
    quote: 'SUNNYVALE, Calif. - October 28, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:09 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 4:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'GE', date: '2027-01-21', hour: '', callEtTime: '07:30', sourceKind: 'ir-site', announcedOn: '', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://www.geaerospace.com/investor-relations/events-reports/ge-aerospace-4th-quarter-2026-earnings-webcast',
    quote: 'January 21, 2027 07:30 am',
    note: 'GE Aerospace IR 이벤트 페이지 — 웹캐스트 시각만 있고 결과 공개 시각은 없다.',
  },
  {
    ticker: 'GEV', date: '2026-10-28', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1996810/000199681026000162/gevpressrelease3q26.htm',
    quote: 'October 28, 2026) - GE Vernova Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 06:16 EDT → 장 시작 전.',
  },
  {
    ticker: 'GEV', date: '2027-01-27', hour: '', callEtTime: '07:30', sourceKind: 'ir-site', announcedOn: '', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://www.gevernova.com/investors/events/4th-quarter-2026-earnings-webcast',
    quote: 'January 27, 2027 07:30 am',
    note: 'GE Vernova IR 이벤트 페이지 — 웹캐스트 시각만 있고 결과 공개 시각은 없다.',
  },
  {
    ticker: 'GILD', date: '2026-10-29', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/882095/000088209526000037/exhibit991earningspressrel.htm',
    quote: 'October 29, 2026 - Gilead Sciences, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 16:03 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 1:30pm PT로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'GOOGL', date: '2026-10-28', hour: 'amc', sourceKind: 'ir-feed', announcedOn: '2026-10-06', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://abc.xyz/investor/news/news-details/2026/Alphabet-Announces-Date-of-Third-Quarter-2026-Financial-Results-Conference-Call-2026-8tpGZsLS6v/default.aspx',
    checkUrl: 'https://abc.xyz/feed/PressRelease.svc/GetPressReleaseList?LanguageId=1&bodyType=1&pressReleaseDateFilter=3&categoryId=1cb807d2-208f-4bc3-9133-6a9ad45ac3b0&pageSize=13&pageNumber=0&tagList=&includeTags=true&year=2026&excludeSelection=1',
    quote: 'will hold its quarterly conference call to discuss third quarter 2026 financial results on Wednesday, October 28, at 1:30pm Pacific Time (4:30pm Eastern Time)',
    note: 'Alphabet IR 피드(abc.xyz/feed/PressRelease.svc) 원문. 통화가 4:30pm ET 라 결과는 장 마감 후.',
  },
  {
    ticker: 'GS', date: '2026-10-13', hour: 'bmo', etTime: '07:30', sourceKind: 'company-pr', announcedOn: '2025-08-18', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://www.goldmansachs.com/pressroom/press-releases/2025/conference-call-dates-to-announce-4q25-and-2026-earnings-results',
    quote: 'Third quarter 2026 - Tuesday, October 13, 2026',
    note: 'Goldman Sachs 보도자료 2025-08-18 «Conference Call Dates to Announce 4Q25 and 2026 Earnings Results» — 결과 약 7:30am ET, 통화 9:30am ET. 홈페이지에도 10/13 공지 노출(10/11 확인).',
  },
  {
    ticker: 'GS', date: '2027-01-19', hour: 'bmo', etTime: '07:30', callEtTime: '09:30', sourceKind: 'company-pr', announcedOn: '2025-12-18', verifiedAt: '2026-12-25T01:46:00Z',
    sourceUrl: 'https://www.goldmansachs.com/pressroom/press-releases/2025/updated-conference-call-number-for-4q25-and-2026-earnings-results',
    quote: 'Fourth quarter 2026 – Tuesday, January 19, 2027',
    note: 'Goldman Sachs 보도자료 2025-12-18 — 결과 약 7:30am ET.',
  },
  {
    ticker: 'HD', date: '2026-11-17', hour: '', callEtTime: '09:00', sourceKind: 'company-pr', announcedOn: '2026-11-03', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://ir.homedepot.com/news-releases/2026/11-03-2026-130236805',
    quote: 'will hold its Third Quarter Earnings Conference Call on Tuesday, November 17, at 9 a.m. ET',
    note: 'PR Newswire 2026-11-03(Home Depot IR 원문). 공지는 통화 시각만 — 결과 공개 시각 구분이 없어 hour 는 비운다(APD 와 같은 처리 · 발표 뒤 8-K 접수 시각으로 채운다).',
  },
  {
    ticker: 'HOOD', date: '2026-10-27', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1783879/000178387926000164/q32026robinhoodexhibit991.htm',
    quote: 'October 27, 2026 - Robinhood Markets, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 16:06 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 5pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'HUBS', date: '2026-11-04', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-21', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://natlawreview.com/press-releases/hubspot-announce-third-quarter-2026-financial-results-november-4-2026',
    checkUrl: 'https://www.stocktitan.net/news/HUBS/hub-spot-to-announce-third-quarter-2026-financial-results-on-rmkz818xqrnw.html',
    quote: 'will report its third quarter 2026 financial results after the U.S. financial markets close on Wednesday, November 4, 2026',
    note: 'Business Wire 사본(ir.hubspot.com 은 봇 차단). 통화 4:30pm ET.',
  },
  {
    ticker: 'IBM', date: '2026-10-21', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-10-07', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/ibm-to-announce-third-quarter-2026-financial-results-302901258.html',
    checkUrl: 'https://www.stocktitan.net/news/IBM/ibm-to-announce-third-quarter-2026-financial-k0gd0wetptx6.html',
    quote: 'will hold its quarterly conference call to discuss its third-quarter 2026 financial results on Wednesday, October 21, 2026 at 5:00 p.m. ET',
    note: 'PR Newswire 2026-10-07.',
  },
  {
    ticker: 'INTC', date: '2026-10-29', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.intc.com/news-events/press-releases/detail/1782/intel-to-report-third-quarter-2026-financial-results',
    quote: 'will report third-quarter financial results on Thursday, October 29, 2026, promptly after close of market',
    note: 'Business Wire 2026-10-06 (Intel IR). FMP·Finnhub 는 추정 10/22 (틀림).',
  },
  {
    ticker: 'IONQ', date: '2026-11-05', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-22', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/406984/ionq-to-report-third-quarter-2026-financial-results-on-november-5-2026',
    quote: 'on Thursday, Nov. 5, 2026, after the financial markets close',
    note: 'Business Wire 사본(IR 원문은 봇 차단). 통화 4:30pm ET.',
  },
  {
    ticker: 'JNJ', date: '2026-10-13', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-08-31', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.businesswire.com/news/home/20260831627428/en/',
    checkUrl: 'https://finance.yahoo.com/healthcare/articles/johnson-johnson-host-investor-conference-210800104.html',
    quote: 'on Tuesday, October 13',
    note: 'Business Wire 2026-08-31(jnj.com 보도자료와 동일). 결과 보도자료는 통화 당일 약 6:45am ET.',
  },
  {
    ticker: 'JNJ', date: '2027-01-26', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-16', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://www.jnj.com/media-center/press-releases/johnson-johnson-to-host-investor-conference-call-on-fourth-quarter-results-2027',
    checkUrl: 'https://finviz.com/news/434467/johnson-johnson-to-host-investor-conference-call-on-fourth-quarter-results',
    quote: 'on Tuesday, January 26th',
    note: 'J&J 보도자료 2026-12-16(jnj.com 은 기계 차단 → 사본으로 확인). 결과는 통화 당일 약 6:45am ET.',
  },
  {
    ticker: 'JPM', date: '2026-10-13', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-09-17', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.businesswire.com/news/home/20260917326544/en/',
    checkUrl: 'https://finance.yahoo.com/markets/stocks/articles/jpmorganchase-host-third-quarter-2026-202200151.html',
    quote: 'third-quarter 2026 financial results on Tuesday, October 13, 2026 at 8:30 a.m. (ET)',
    note: 'Business Wire 2026-09-17. 결과는 약 7:00am ET.',
  },
  {
    ticker: 'JPM', date: '2027-01-14', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2025-05-21', verifiedAt: '2026-12-18T11:30:00Z',
    sourceUrl: 'https://www.jpmorganchase.com/ir/news/2025/jpmc-announces-conference-calls-to-review-first-quarter-second-quarter-third-quarter-and-fourth-quarter-2026-earnings',
    quote: 'Fourth-quarter 2026 – Thursday, January 14, 2027 at 8:30 a.m. (Eastern)',
    note: 'JPMorganChase IR 보도자료 2025-05-21 — 같은 글 «scheduled to be released at approximately 6:45 a.m.». 12/18 FMP amc 오류 덮기.',
  },
  {
    ticker: 'KLAC', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/319201/000031920126000032/exhibit991earningsrelease0.htm',
    quote: 'October 28, 2026 - KLA Corporation',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:07 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 2:00pm PT로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'KMB', date: '2026-11-05', hour: 'bmo', callEtTime: '08:00', sourceKind: 'sec-8k', announcedOn: '2026-10-15', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/0000055785/000110465926115960/tm2627599d1_ex99-1.htm',
    checkUrl: 'https://finviz.com/news/402842/kimberly-clark-announces-preliminary-third-quarter-2026-results-and-provides-full-year-2026-outlook-consistent-with-previous-expectations',
    quote: 'will issue its final third quarter 2026 results on Thursday, November 5',
    note: '10/15 잠정 실적 보도자료(8-K 첨부 99.1)에 «최종 결과 11/5» 명시 — 공개 약 6:30am ET·Q&A 8:00am ET(사본 기준, 원문에 &nbsp; 섞임).',
  },
  {
    ticker: 'KO', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/21344/000162828026067403/a2026q3earningsreleaseex-9.htm',
    quote: 'Oct. 27, 2026 - The Coca-Cola Company today reported third quarter 2026 results.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 06:58 EDT → 장 시작 전.',
  },
  {
    ticker: 'LDOS', date: '2026-11-03', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-03', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1336920/000133692026000290/ldos100226q3pressreleaseex.htm',
    quote: 'RESTON, Va., November 3, 2026 - Leidos Holdings, Inc.',
    note: '실적 보도자료(8-K 첨부 99.1) 머리 날짜 November 3, 2026 — EDGAR 접수 11/2 17:38 EST(17:30 이후 접수라 제출일 11/3·다음 날 아침 공개) → 11/3 장 시작 전.',
  },
  {
    ticker: 'LIN', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1707925/000165495426009199/lin_ex991.htm',
    quote: 'October 29, 2026 - Linde plc (Nasdaq: LIN) today reported third-quarter 2026 net income',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 07:10 EDT → 장 시작 전.',
  },
  {
    ticker: 'LLY', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/59478/000005947826000104/q326lillysalesandearningsp.htm',
    quote: 'October 29, 2026 - Eli Lilly and Company',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 07:03 EDT → 장 시작 전.',
  },
  {
    ticker: 'LOW', date: '2026-11-18', hour: 'bmo', etTime: '06:00', callEtTime: '09:00', sourceKind: 'sec-8k', announcedOn: '2026-11-18', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/60667/000006066726000126/exhibit991-10302026.htm',
    quote: 'is scheduled for today, Wednesday, November 18, at 9 a.m. ET',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — 머리글 «For 6:00 a.m. ET Release»(EDGAR 접수는 08:45 EST 로 늦다 — 장전 판정은 원문의 공개 시각). 11/9 엔 IR 일정이 «tentative» 뿐이라 빠졌던 종목.',
  },
  {
    ticker: 'LRCX', date: '2026-10-21', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-09-30', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/lam-research-corporation-announces-september-quarter-financial-conference-call-302894849.html',
    checkUrl: 'https://finance.yahoo.com/markets/stocks/articles/lam-research-corporation-announces-september-200500804.html',
    quote: 'on Wednesday, October 21, 2026, beginning at 2:00 p.m. Pacific Daylight Time (5:00 p.m. Eastern Daylight Time)',
    note: 'PR Newswire 2026-09-30.',
  },
  {
    ticker: 'LUNR', date: '2026-11-12', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/412209/intuitive-machines-announces-date-for-third-quarter-2026-financial-results-conference-call',
    quote: 'on Thursday, November 12, 2026, before the market opens',
    note: 'GlobeNewswire 사본(IR 원문은 봇 차단). 통화 8:30am ET.',
  },
  {
    ticker: 'MA', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1141391/000114139126000122/ma09302026-exx991xearnings.htm',
    quote: 'October 29, 2026 - Mastercard Incorporated',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 08:04 EDT → 장 시작 전.',
  },
  {
    ticker: 'MDB', date: '2026-12-01', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-05', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://finviz.com/news/417039/mongodb-inc-announces-date-of-third-quarter-fiscal-2027-earnings-call',
    quote: 'after the U.S. financial markets close on Tuesday, December 1, 2026',
    note: 'PR Newswire 2026-11-05 사본. 통화 5:00pm ET.',
  },
  {
    ticker: 'MO', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/764180/000076418026000112/exhibit991erq32026.htm',
    quote: 'October 29, 2026 - Altria Group, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 07:04 EDT → 장 시작 전.',
  },
  {
    ticker: 'MPC', date: '2026-11-03', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-03', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1510295/000151029526000069/mpcq32026earningsrelease.htm',
    quote: 'Nov. 3, 2026 - Marathon Petroleum Corp.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-03 08:07 EST → 장 시작 전.',
  },
  {
    ticker: 'MRK', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/310158/000110465926119825/tm2628203d1_ex99-1.htm',
    quote: 'Oct. 29, 2026 - Merck & Co., Inc., Rahway, N.J., USA (NYSE: MRK), known as MSD outside',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 06:43 EDT → 장 시작 전.',
  },
  {
    ticker: 'MRVL', date: '2026-12-01', hour: '', callEtTime: '16:30', sourceKind: 'ir-site', announcedOn: '2026-11-06', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://investor.marvell.com/news-events/press-releases/detail/1041/marvell-technology-inc-announces-conference-call-to-review-third-quarter-of-fiscal-year-2027-financial-results',
    quote: 'following the release of its third quarter of fiscal year 2027 financial results on Tuesday, December 1, 2026, at 1:30 p.m. Pacific Time',
    note: 'IR 보도자료 2026-11-06. 결과 공개 시각 미공지 — 통화 1:30pm PT(=4:30pm ET)뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'MS', date: '2026-10-14', hour: 'bmo', etTime: '07:30', sourceKind: 'ir-site', announcedOn: '2025-09-11', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://www.morganstanley.com/about-us-ir/morgan-stanley-third-quarter-2026-investor-conference-call',
    quote: 'third quarter 2026 financial results on Wednesday, October 14, 2026, at approximately 7:30 a.m. (ET)',
    note: 'Morgan Stanley IR «third quarter 2026 investor conference call» 페이지(2025-09-11 보도자료 인용). 통화 9:30am ET.',
  },
  {
    ticker: 'MS', date: '2027-01-14', hour: 'bmo', etTime: '07:30', callEtTime: '09:30', sourceKind: 'company-pr', announcedOn: '2026-02-19', verifiedAt: '2026-12-25T01:46:00Z',
    sourceUrl: 'https://www.morganstanley.com/press-releases/morgan-stanley-schedules-4q-and-fy-2026-investor-call',
    quote: 'full-year 2026 financial results on Thursday, January 14, 2027, at approximately 7:30 a.m. (ET)',
    note: 'Morgan Stanley 보도자료 2026-02-19. 통화 9:30am ET.',
  },
  {
    ticker: 'MSFT', date: '2026-10-28', hour: 'amc', sourceKind: 'ir-site', announcedOn: '2026-10-07', verifiedAt: '2026-10-18T00:23:40Z',
    sourceUrl: 'https://www.microsoft.com/en-us/investor/faq',
    quote: 'October 28, 2026',
    note: '회사 FAQ Q1 표: Earnings will be released after the stock market closes. 정확한 결과 공개 시각은 공란 유지(통화 시각과 구별).',
  },
  {
    ticker: 'MU', date: '2026-12-17', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-11-19', verifiedAt: '2026-12-23T16:38:00Z',
    sourceUrl: 'https://finviz.com/news/434967/micron-technology-inc-reports-record-results-for-the-first-quarter-of-fiscal-2027',
    quote: 'BOISE, Idaho, Dec. 17, 2026 (GLOBE NEWSWIRE) -- Micron Technology, Inc. (Nasdaq: MU) today announced results for its first quarter of fiscal 2027',
    note: '실제 실적 보도자료(GlobeNewswire) 사본 — 공개 2026-12-17 4:01 PM ET → 장 마감 후. 일정 공지(11/19)에는 통화 2:30pm MT(=4:30pm ET)만 있었다. IR·EDGAR 원문은 봇 차단.',
  },
  {
    ticker: 'NEE', date: '2026-10-21', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-10-07', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/nextera-energy-announces-date-for-release-of-third-quarter-2026-financial-results-302900429.html',
    checkUrl: 'https://www.stocktitan.net/news/NEE/next-era-energy-announces-date-for-release-of-third-quarter-2026-tp8pitlkt97o.html',
    quote: 'before the opening of the New York Stock Exchange on Wednesday, Oct. 21, 2026',
    note: 'PR Newswire 2026-10-07. FMP 는 10/27 (틀림).',
  },
  {
    ticker: 'NET', date: '2026-11-05', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-13', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finance.yahoo.com/markets/stocks/articles/cloudflare-announces-date-third-quarter-201500479.html',
    quote: 'after the U.S. market closes on Thursday, November 5, 2026',
    note: 'Business Wire 사본(Yahoo, IR 원문은 봇 차단). 통화 2:00pm PT(5:00pm ET).',
  },
  {
    ticker: 'NFLX', date: '2026-10-20', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-09-14', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/netflix-to-announce-third-quarter-2026-financial-results-302873060.html',
    quote: 'on Tuesday October 20th, 2026, at approximately 1:01 p.m. Pacific Time',
    note: 'PR Newswire 2026-09-14(Netflix IR PDF 와 동일). 1:01pm PT(=4:01pm ET) 게시.',
  },
  {
    ticker: 'NFLX', date: '2027-01-21', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-12-14', verifiedAt: '2026-12-25T01:46:00Z',
    sourceUrl: 'https://s22.q4cdn.com/959853165/files/doc_news/Netflix-to-Announce-Fourth-Quarter-2026-Financial-Results-2026.pdf',
    checkUrl: 'https://finviz.com/news/433293/netflix-to-announce-fourth-quarter-2026-financial-results',
    quote: 'on Thursday, January 21st, 2027, at approximately 1:01 p.m. Pacific Time',
    note: 'Netflix IR 2026-12-14(PR Newswire 동일). 1:01pm PT(=4:01pm ET) 게시.',
  },
  {
    ticker: 'NKE', date: '2026-12-17', hour: 'amc', etTime: '16:15', callEtTime: '17:00', sourceKind: 'ir-site', announcedOn: '2026-11-20', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://investors.nike.com/news-events/press-releases/detail/580/nike-inc-announces-second-quarter-fiscal-2027-earnings-and-conference-call',
    quote: 'plans to release its second quarter fiscal 2027 financial results on Thursday, December 17, 2026, at approximately 1:15 p.m. PT, following the close of regular stock market trading hours',
    note: 'IR 보도자료(Business Wire) 2026-11-20. 결과 1:15pm PT(=4:15pm ET)·통화 2:00pm PT.',
  },
  {
    ticker: 'NOW', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1373715/000137371526000092/erq3fy26.htm',
    quote: 'billion, up 70% from the beginning of the year SANTA CLARA, Calif. - October 28, 2026 - ServiceNow',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:14 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 2pm PDT로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'NVDA', date: '2026-11-17', hour: 'amc', etTime: '16:20', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-28', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://nvidianews.nvidia.com/news/nvidia-sets-conference-call-for-third-quarter-financial-results-6928873',
    quote: 'NVIDIA will host a conference call on Tuesday, November 17, at 2 p.m. PT (5 p.m. ET)',
    note: 'NVIDIA 뉴스룸 2026-10-28. 같은 공지가 «results are publicly announced at approximately 1:20 p.m. PT»(=4:20pm ET, 장 마감 후)라고 밝힌다. 10/7 PENDING 메모의 «수요일(11/18)» 예상은 틀렸다 — 회사 공지는 화요일 11/17.',
  },
  {
    ticker: 'NVO', date: '2026-11-04', hour: '', sourceKind: 'sec-8k', announcedOn: '2026-08-04', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/0000353278/000035327826000023/caq22026.htm',
    quote: '4 November 2026 Financial results for the first nine months of 2026',
    note: '2026년 2분기 보고서(SEC 6-K) 말미 재무 일정표. 결과 공개 시각 미공지라 hour 는 비운다(덴마크 회사 — 통상 미국 장 시작 전).',
  },
  {
    ticker: 'O', date: '2026-11-02', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-11-02', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/726728/000072672826000056/o-991q32026.htm',
    quote: 'SAN DIEGO, CALIFORNIA, November 2, 2026...Realty Income Corporation',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-02 16:07 EST → 장 마감 후. 같은 보도자료가 실적 통화를 당일 2:00pm PST로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'OKTA', date: '2026-12-01', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-02', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://finviz.com/news/413169/okta-to-announce-third-quarter-fiscal-year-2027-financial-results-on-december-1-2026',
    quote: 'after the U.S. market close on Tuesday, December 1, 2026',
    note: 'Business Wire 2026-11-02 사본. 통화 5:00pm ET.',
  },
  {
    ticker: 'ORCL', date: '2026-12-14', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-12-07', verifiedAt: '2026-12-23T16:38:00Z',
    sourceUrl: 'https://finviz.com/news/430577/oracle-sets-the-date-for-its-second-quarter-fiscal-year-2027-earnings-announcement',
    quote: 'second quarter fiscal year 2027 results will be released on Monday, December 14th, after the close of the market',
    note: 'PR Newswire 2026-12-07 사본(IR 원문은 봇 차단). 통화 4:00pm CT(=5:00pm ET). 실적 보도자료 공개 2026-12-14 4:05 PM ET.',
  },
  {
    ticker: 'OXY', date: '2026-11-09', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-10-01', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://finviz.com/news/398041/occidental-to-announce-third-quarter-results-monday-november-9-2026-hold-conference-call-tuesday-november-10-2026',
    quote: 'will announce its third quarter 2026 financial results after close of market on Monday, November 9, 2026',
    note: 'GlobeNewswire 2026-10-01 사본. 실적 통화는 다음 날(11/10) 1:00pm ET — 발표일과 날이 달라 callEtTime 은 넣지 않는다.',
  },
  {
    ticker: 'PANW', date: '2026-11-18', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-11-03', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/palo-alto-networks-to-announce-fiscal-first-quarter-2027-financial-results-on-wednesday-november-18-2026-302927448.html',
    quote: 'after U.S. markets close on Wednesday, November 18, 2026',
    note: 'PR Newswire 2026-11-03. 회계 2027년 1분기(10/31 마감). 웹캐스트 1:30pm PT(4:30pm ET).',
  },
  {
    ticker: 'PATH', date: '2026-12-03', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-05', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://investingnews.com/uipath-announces-third-quarter-fiscal-2027-financial-results-conference-call/',
    quote: 'after the market closes on Thursday, December 3, 2026',
    note: 'Business Wire 2026-11-05 사본. 통화 5:00pm ET.',
  },
  {
    ticker: 'PEG', date: '2026-11-02', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-02', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/81033/000119312526442778/d175962dex99.htm',
    quote: 'November 2, 2026) Public Service Enterprise Group (NYSE: PEG) reported the following',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-02 09:00 EST → 장 시작 전.',
  },
  {
    ticker: 'PFE', date: '2026-11-03', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-03', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/78003/000007800326000125/pfe-9272026xex99.htm',
    quote: 'November 3, 2026 - Pfizer Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-03 08:07 EST → 장 시작 전.',
  },
  {
    ticker: 'PG', date: '2027-01-22', hour: '', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-18', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://us.pg.com/newsroom/news-releases/PG-to-Webcast-Discussion-of-Second-Quarter-FY-2627-Earnings-Results-on-January-22/',
    quote: 'webcast a discussion of its second quarter earnings results on January 22, 2027',
    note: 'P&G 보도자료 2026-12-18. 웹캐스트 8:30am ET, 결과 공개 시각은 적혀 있지 않다.',
  },
  {
    ticker: 'PL', date: '2026-12-10', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-10', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://finviz.com/news/420187/planet-to-announce-fiscal-third-quarter-2027-results-on-thursday-december-10-2026',
    quote: 'after market close on Thursday, December 10, 2026',
    note: 'Business Wire 2026-11-10 사본. 통화 5:00pm ET.',
  },
  {
    ticker: 'PLD', date: '2026-10-15', hour: '', sourceKind: 'company-pr', announcedOn: '2026-09-03', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/prologis-to-announce-third-quarter-2026-results-october-15-2026-302869338.html',
    checkUrl: 'https://finviz.com/news/388950/prologis-to-announce-third-quarter-2026-results-october-15-2026',
    quote: 'on Thursday, October 15, 2026, at 9:00 a.m. PT/12:00 p.m. ET',
    note: 'PR Newswire 2026-09-03. 공지는 웹캐스트·통화 시각(12:00pm ET)만 밝히고 결과 배포 시각 구분이 없어 hour 는 비워 둔다.',
  },
  {
    ticker: 'PLD', date: '2027-01-21', hour: 'bmo', callEtTime: '12:00', sourceKind: 'company-pr', announcedOn: '2026-12-09', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://finviz.com/news/431991/prologis-to-announce-fourth-quarter-2026-results-on-january-21-2027',
    quote: 'Prologis to Announce Fourth Quarter 2026 Results on January 21, 2027',
    note: 'PR Newswire 2026-12-09 사본. 결과를 다루는 통화가 당일 12:00pm ET 라 장후일 수 없다(전년 4분기 결과 배포 8:00am ET) — 공급사 amc 오류 덮기.',
  },
  {
    ticker: 'PLTR', date: '2026-11-02', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-11-02', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1321655/000132165526000045/a2026q3ex991pressrelease.htm',
    quote: 'today announced financial results for the third quarter ended September 30, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-02 16:06 EST → 장 마감 후. 인용문엔 날짜가 없다 — 발표일 근거는 EDGAR 접수 시각(같은 날 제출). 같은 보도자료가 실적 통화를 당일 5:00pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'PLUG', date: '2026-11-09', hour: '', callEtTime: '16:30', sourceKind: 'sec-8k', announcedOn: '2026-10-15', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/0001093691/000110465926115964/tm2627628d1_ex99-1.htm',
    checkUrl: 'https://finviz.com/news/402855/plug-power-reports-continued-business-progress-sets-dates-for-third-quarter-2026-earnings-call-and-global-plug-symposium',
    quote: 'Plug will announce its third quarter 2026 financial results on November 9, 2026, followed by a conference call and webcast',
    note: '10/15 보도자료(8-K 첨부 99.1). 결과 공개 시각 미공지 — 통화 4:30pm ET 뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'PSA', date: '2026-10-26', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-26', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1393311/000162828026067283/psa-102626xex99_1.htm',
    quote: 'FRISCO, Texas, October 26, 2026 - Public Storage',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-26 16:11 EDT → 장 마감 후. 보도자료에 통화 시각이 없다 — 장후 판정은 접수 시각(정규장 마감 직후)과 머리 날짜 일치만이 근거.',
  },
  {
    ticker: 'PSX', date: '2026-10-28', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1534701/000153470126000035/psx-2026930_ex991.htm',
    quote: 'October 28, 2026 - Phillips 66',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 06:47 EDT → 장 시작 전.',
  },
  {
    ticker: 'PWR', date: '2026-10-29', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1050915/000119312526436949/d77812dex991.htm',
    quote: 'October 29, 2026 - Quanta Services, Inc. (NYSE: PWR) today announced results for the',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 06:58 EDT → 장 시작 전.',
  },
  {
    ticker: 'PYPL', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1633917/000163391726000086/pypl3q-26earningsrelease.htm',
    quote: 'October 27, 2026) - PayPal Holdings, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 07:02 EDT → 장 시작 전.',
  },
  {
    ticker: 'QCOM', date: '2026-11-04', hour: 'amc', callEtTime: '16:45', sourceKind: 'company-pr', announcedOn: '2026-10-22', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.qualcomm.com/news/releases/2026/10/qualcomm-schedules-fourth-quarter-and-fiscal-2026-earnings-relea',
    checkUrl: 'https://investingnews.com/qualcomm-schedules-fourth-quarter-and-fiscal-2026-earnings-release-and-conference-call/',
    quote: 'financial results for its fourth quarter and fiscal 2026 on Wednesday, November 4, 2026, after the close of the market',
    note: 'Qualcomm 보도자료(원문은 스크립트 렌더 — 사본 investingnews 로 확인). 통화 1:45pm PT(4:45pm ET).',
  },
  {
    ticker: 'REGN', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/872589/000087258926000032/exhibit991q32026.htm',
    quote: 'October 30, 2026) -- Regeneron Pharmaceuticals, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-30 06:50 EDT → 장 시작 전.',
  },
  {
    ticker: 'REGN', date: '2027-01-29', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-25T03:37:00Z',
    sourceUrl: 'https://investor.regeneron.com/news-releases/news-release-details/regeneron-report-fourth-quarter-and-full-year-2026-financial-and',
    checkUrl: 'https://finviz.com/news/434989/regeneron-to-report-fourth-quarter-and-full-year-2026-financial-and-operating-results-and-host-conference-call-and-webcast-on-january-29-2027',
    quote: 'on Friday, January 29, 2027, before the U.S. financial markets open',
    note: 'GlobeNewswire 보도자료 2026-12-17 — 장 시작 전, 통화 8:30am ET.',
  },
  {
    ticker: 'RKLB', date: '2026-11-09', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-20', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/404901/rocket-lab-announces-date-of-third-quarter-2026-financial-results',
    quote: 'following the close of the U.S. markets on Monday November 9',
    note: 'Business Wire 사본(IR 원문은 봇 차단). 통화 2:00pm PT(5:00pm ET).',
  },
  {
    ticker: 'S', date: '2026-12-03', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-12', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://finviz.com/news/422106/sentinelone-announces-date-of-fiscal-third-quarter-2027-financial-results-conference-call-and-participation-in-upcoming-investor-conference',
    quote: 'Results will be released after market close on Thursday, December 3, 2026',
    note: 'Business Wire 2026-11-12 사본. 통화 5:00pm ET.',
  },
  {
    ticker: 'SBUX', date: '2026-10-29', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/829224/000082922426000154/sbux-09272026xearningsrele.htm',
    quote: 'October 29, 2026 - Starbucks Corporation',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 16:07 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 1:15pm PT로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'SEDG', date: '2026-11-04', hour: 'bmo', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-10-15', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/402903/solaredge-to-announce-financial-results-for-the-third-quarter-ended-september-30-2026-on-wednesday-november-4-2026',
    quote: 'will report financial results for the third quarter ended September 30, 2026, before market open on Wednesday, November 4, 2026',
    note: 'Business Wire 사본. 통화 8:00am ET.',
  },
  {
    ticker: 'SERV', date: '2026-11-05', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-22', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.manilatimes.net/2026/10/22/tmt-newswire/globenewswire/serve-robotics-to-report-third-quarter-2026-financial-results-host-conference-call-and-webcast-on-november-5/2451661',
    quote: 'third quarter financial results Thursday, November 5, 2026 after market close',
    note: 'GlobeNewswire 사본(IR 원문은 봇 차단). 통화 2pm PT(5pm ET).',
  },
  {
    ticker: 'SHW', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/89800/000008980026000054/shwearningsrelease3q2026.htm',
    quote: 'October 27, 2026 - The Sherwin-Williams Company',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 07:04 EDT → 장 시작 전.',
  },
  {
    ticker: 'SLB', date: '2027-01-22', hour: 'bmo', etTime: '07:00', callEtTime: '09:30', sourceKind: 'company-pr', announcedOn: '2026-12-22', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://www.slb.com/newsroom/press-release/2026/pr-2026-1222-q4-earnings-call-announcement',
    quote: 'will hold a conference call on January 22, 2027',
    note: 'SLB 보도자료 2026-12-22 — 결과 7:00am ET.',
  },
  {
    ticker: 'SMCI', date: '2026-11-03', hour: '', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-20', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/404916/supermicro-provides-first-quarter-of-fiscal-year-2027-preliminary-business-update',
    quote: 'first quarter fiscal 2027 financial results on Tuesday, November 3, 2026, at 5:00 p.m. ET',
    note: '10/20 잠정 실적 보도자료 사본(IR 원문은 봇 차단). 결과 공개 시각 미공지 — 통화 5:00pm ET 뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'SMR', date: '2026-11-05', hour: '', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/399046/nuscale-power-to-hold-third-quarter-2026-earnings-conference-call',
    quote: 'review third quarter 2026 results on Thursday, November 5, 2026, at 5:00 p.m. ET',
    note: 'Business Wire 사본. 결과 공개 시각 미공지 — 통화 5:00pm ET 뿐이라 hour 는 비운다(통화 시각으로 장후를 단정하지 않는다 · 관문 11040422).',
  },
  {
    ticker: 'SNOW', date: '2026-12-02', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-11-02', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.snowflake.com/en/news/press-releases/fy27-q3-earnings-date-announcement/',
    checkUrl: 'https://investingnews.com/snowflake-to-announce-financial-results-for-the-third-quarter-of-fiscal-2027-on-december-2-2026/',
    quote: 'following the close of the U.S. markets on Wednesday, December 2, 2026',
    note: '회사 보도자료 2026-11-02(원문 403 — 확인은 사본). 통화 2:00pm PT(=5:00pm ET).',
  },
  {
    ticker: 'SO', date: '2026-11-05', hour: 'bmo', callEtTime: '13:00', sourceKind: 'company-pr', announcedOn: '2026-09-25', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/395620/southern-company-third-quarter-2026-earnings-to-be-released-november-5',
    quote: '1 p.m. ET on Thursday, November 5. Investors, media and the public',
    note: 'PR Newswire 사본. 같은 글: 결과는 11/5 7:30am ET «까지» 공개(분 단위 시각이 아니라 etTime 은 비운다), 통화 1:00pm ET.',
  },
  {
    ticker: 'SOFI', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1818874/000181887426000065/a2026q3earningsrelease.htm',
    quote: 'October 27, 2026 - SoFi Technologies, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 07:02 EDT → 장 시작 전.',
  },
  {
    ticker: 'SPCX', date: '2026-10-20', hour: 'amc', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-10-16', verifiedAt: '2026-12-25T03:46:00Z',
    sourceUrl: 'https://ir.spacex.com/updates/releases-details/2026/SpaceX-to-Post-Third-Quarter-2026-Results-and-Host-Webcast-on-October-20-2026-2026-QssQGye3im/default.aspx',
    checkUrl: 'https://driveteslacanada.ca/spacex/spacex-q3-2026-earnings-october-20/',
    quote: 'results on Tuesday, October 20',
    note: '회사 IR 보도자료 2026-10-16(PDF 원문 확인: 장 마감 후, 웹캐스트 4:30pm ET) — 기계 판독은 보도 사본.',
  },
  {
    ticker: 'SRE', date: '2026-11-05', hour: 'bmo', callEtTime: '12:00', sourceKind: 'company-pr', announcedOn: '2026-10-19', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/404197/sempra-to-report-third-quarter-2026-earnings-on-november-5',
    quote: 'ET on Thursday, November 5. Senior leaders',
    note: 'PR Newswire 사본. 본문: 결과 11/5 8am ET «까지» 공개(etTime 비움), 통화 12:00pm ET.',
  },
  {
    ticker: 'SYM', date: '2026-11-23', hour: 'amc', callEtTime: '17:00', sourceKind: 'sec-8k', announcedOn: '2026-11-23', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1837240/000183724026000047/q4268-k_ex991.htm',
    quote: 'Wilmington, Massachusetts (November 23, 2026)',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-23 16:02 EST → 장 마감 후. 웹캐스트 5:00pm ET.',
  },
  {
    ticker: 'T', date: '2027-01-27', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-11-30', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/att-to-release-fourth-quarter-2026-earnings-on-jan-27-302952867.html',
    quote: 'will release its fourth-quarter 2026 results before the New York Stock Exchange opens on Wednesday, Jan. 27, 2027',
    note: 'PR Newswire 2026-11-30. 통화 8:30am ET.',
  },
  {
    ticker: 'TEAM', date: '2026-11-05', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/398890/atlassian-announces-date-for-first-quarter-of-fiscal-year-2027-financial-results',
    quote: 'after market close on Thursday, November 5, 2026',
    note: 'Business Wire 사본. 통화 2:00pm PT(5:00pm ET). 공지일 미확인.',
  },
  {
    ticker: 'TER', date: '2026-10-28', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/97210/000119312526434981/ter-ex99_1.htm',
    quote: 'will follow at 8:30 a.m. ET, October 28, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 06:00 EDT → 장 시작 전.',
  },
  {
    ticker: 'TJX', date: '2026-11-18', hour: 'bmo', callEtTime: '11:00', sourceKind: 'company-pr', announcedOn: '2026-11-04', verifiedAt: '2026-11-09T00:40:00Z',
    sourceUrl: 'https://www.businesswire.com/news/home/20261104548924/en/The-TJX-Companies-Inc.-to-Report-Q3-FY27-Results-November-18-2026',
    checkUrl: 'https://uk.finance.yahoo.com/news/tjx-companies-inc-report-q3-161500330.html',
    quote: 'plans to release its third quarter Fiscal 2027 sales and earnings results on Wednesday, November 18, 2026, before 9:30 a.m. ET',
    note: 'Business Wire 2026-11-04(원문은 봇 차단 — 확인은 Yahoo 사본). 통화 11:00am ET.',
  },
  {
    ticker: 'TMUS', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1283699/000128369926000128/tmus09302026ex991.htm',
    quote: 'October 28, 2026 - T-Mobile US, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:02 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 4:30pm EDT로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'TMUS', date: '2027-01-28', hour: 'amc', etTime: '16:05', callEtTime: '16:30', sourceKind: 'company-pr', announcedOn: '2026-12-10', verifiedAt: '2026-12-25T01:47:00Z',
    sourceUrl: 'https://finviz.com/news/432458/t-mobile-to-host-q4-and-full-year-2026-earnings-call-on-january-28-2027',
    quote: 'will be available at approximately 4:05 p.m. ET on Thursday, January 28, 2027',
    note: 'T-Mobile 보도자료 2026-12-10 사본. 통화 4:30pm ET.',
  },
  {
    ticker: 'TSLA', date: '2026-10-21', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-02', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1318605/000162828026064366/exhibit991111111.htm',
    quote: 'Tesla will post its financial results for the third quarter of 2026 after market close on Wednesday, October 21, 2026',
    note: 'SEC 8-K(Item 2.02) 첨부 99.1, 2026-10-02. 웹캐스트 5:30pm ET.',
  },
  {
    ticker: 'TSM', date: '2026-10-15', hour: 'bmo', etTime: '02:00', sourceKind: 'ir-site', announcedOn: '', verifiedAt: '2026-10-07T16:15:00Z',
    sourceUrl: 'https://investor.tsmc.com/english/quarterly-results/teleconference',
    quote: 'Thursday, October 15, 2026',
    note: 'TSMC IR «Third Quarter 2026 Earnings Conference»: 10/15 02:00–03:30 ET (대만 14:00). Wall Street Horizon CONFIRMED 10/15 Before Market.',
  },
  {
    ticker: 'TSM', date: '2027-01-14', hour: 'bmo', etTime: '01:00', sourceKind: 'ir-site', announcedOn: '2026-12-24', verifiedAt: '2026-12-28T20:05:00Z',
    sourceUrl: 'https://investor.tsmc.com/english/quarterly-results/2026/q4',
    quote: 'will be held on Thursday, January 14, 2027',
    note: 'TSMC IR 4분기 실적 설명회: 2027-01-14 대만 14:00(=01:00 ET). 대만 거래소 공시 2026-12-24(winvest.tw 102184)도 같은 날짜.',
  },
  {
    ticker: 'TWLO', date: '2026-10-29', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1447669/000144766926000106/twloq326ex991.htm',
    quote: 'October 29, 2026--Twilio',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-29 16:07 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 5:00pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'UNH', date: '2026-10-13', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-09-15', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://secure.businesswire.com/news/home/20260915310982/en/UnitedHealth-Group-Announces-Earnings-Release-Date',
    checkUrl: 'https://finviz.com/news/392380/unitedhealth-group-announces-earnings-release-date',
    quote: 'will release its third quarter 2026 financial results on Tuesday, October 13, 2026, before the market opens',
    note: 'Business Wire 2026-09-15. 통화 8:00am ET.',
  },
  {
    ticker: 'UNH', date: '2027-01-15', hour: 'bmo', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-12-21', verifiedAt: '2026-12-25T01:46:00Z',
    sourceUrl: 'https://www.businesswire.com/news/home/20261221066898/en/UnitedHealth-Group-Announces-Earnings-Release-Date',
    checkUrl: 'https://finviz.com/news/435729/unitedhealth-group-announces-earnings-release-date',
    quote: 'full year 2026 financial results on Friday, January 15, 2027, before the market opens',
    note: 'Business Wire 2026-12-21. 통화 8:00am ET.',
  },
  {
    ticker: 'UPS', date: '2026-10-27', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1090727/000162828026067381/exhibit991-earningspressre.htm',
    quote: 'ATLANTA - October 27, 2026 - UPS',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 06:05 EDT → 장 시작 전.',
  },
  {
    ticker: 'UPST', date: '2026-11-03', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-03', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1647639/000164763926000083/upst991prq32026.htm',
    quote: 'November 3, 2026 - Upstart Holdings, Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-03 08:10 EST → 장 시작 전.',
  },
  {
    ticker: 'V', date: '2026-10-27', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-27', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1403161/000140316126000126/q42026earningsrelease.htm',
    quote: 'Fiscal Fourth Quarter and Full-Year 2026 Results San Francisco, October 27, 2026 - Visa',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-27 16:05 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 5:00pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'VICI', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1705696/000170569626000119/viciq32026earningsrelease.htm',
    quote: 'October 28, 2026 - VICI Properties Inc.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:16 EDT → 장 마감 후. 보도자료에 통화 시각이 없다 — 장후 판정은 접수 시각(정규장 마감 직후)과 머리 날짜 일치만이 근거.',
  },
  {
    ticker: 'VKTX', date: '2026-10-28', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1607678/000119312526436145/vktx-ex99_1.htm',
    quote: 'October 28, 2026 -- Viking Therapeutics, Inc. (Viking) (Nasdaq: VKTX), a clinical-stage',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 16:10 EDT → 장 마감 후. 같은 보도자료가 실적 통화를 당일 4:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'VLO', date: '2027-01-28', hour: 'bmo', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-12-01', verifiedAt: '2026-12-25T03:37:00Z',
    sourceUrl: 'https://finviz.com/news/428684/valero-energy-corporation-to-announce-fourth-quarter-and-full-year-2026-earnings-results-on-january-28-2027',
    quote: 'will host a conference call on Thursday, January 28, 2027, at 10:00 a.m. ET',
    note: 'Business Wire 보도자료 2026-12-01 — 결과는 통화(10:00am ET) 전 그날 아침.',
  },
  {
    ticker: 'VRT', date: '2026-10-28', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-28', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1674101/000162828026067707/q32026exhibit991vrt10282026.htm',
    quote: 'Oct. 28, 2026 - Vertiv Holdings Co',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-28 06:02 EDT → 장 시작 전.',
  },
  {
    ticker: 'VRTX', date: '2026-11-02', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-11-02', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/875320/000087532026000287/ex-991_q32026.htm',
    quote: 'today reported consolidated financial results for the third quarter ended September 30, 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-11-02 16:05 EST → 장 마감 후. 인용문엔 날짜가 없다 — 발표일 근거는 EDGAR 접수 시각(같은 날 제출). 같은 보도자료가 실적 통화를 당일 4:30pm ET로 밝혀 장후 발표를 뒷받침한다.',
  },
  {
    ticker: 'VST', date: '2026-11-06', hour: '', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-09-29', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://finviz.com/news/396792/vistra-to-report-third-quarter-results-on-nov-6-2026',
    quote: 'on Friday, Nov. 6, 2026, during a live conference call and webcast beginning at 10 a.m. ET',
    note: 'PR Newswire 사본. 날짜·통화 시각만 공지 — 결과 공개 시각 구분이 없어 hour 는 비운다.',
  },
  {
    ticker: 'VZ', date: '2026-10-26', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-26', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/732712/000073271226000049/a2026q3exhibit99.htm',
    quote: 'today announced third-quarter 2026 results that set new company benchmarks',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-26 07:00 EDT → 장 시작 전. 인용문엔 날짜가 없다 — 발표일 근거는 EDGAR 접수 시각(같은 날 제출).',
  },
  {
    ticker: 'WDAY', date: '2026-11-24', hour: 'amc', callEtTime: '16:30', sourceKind: 'sec-8k', announcedOn: '2026-11-24', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1327811/000132781126000057/wday-10312026x991.htm',
    quote: 'Workday plans to host a conference call today to review its fiscal 2027 third quarter financial results',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-24 16:01 EST → 장 마감 후. 통화 1:30pm PT(=4:30pm ET).',
  },
  {
    ticker: 'WELL', date: '2026-10-26', hour: 'amc', sourceKind: 'sec-8k', announcedOn: '2026-10-26', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/766704/000076670426000043/a3q26pressreleaseprnnewswi.htm',
    quote: 'Welltower Reports Third Quarter 2026 Results Toledo, Ohio, October 26, 2026.',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-26 16:33 EDT → 장 마감 후. 보도자료에 통화 시각이 없다 — 장후 판정은 접수 시각(정규장 마감 직후)과 머리 날짜 일치만이 근거.',
  },
  {
    ticker: 'WFC', date: '2026-10-13', hour: 'bmo', etTime: '07:00', sourceKind: 'company-pr', announcedOn: '2026-10-05', verifiedAt: '2026-10-11T00:30:00Z',
    sourceUrl: 'https://newsroom.wf.com/news-releases/news-details/2026/Wells-Fargo-Updates-2026-Earnings-Release-Date-Information/default.aspx',
    checkUrl: 'https://finviz.com/news/398645/wells-fargo-to-announce-third-quarter-2026-earnings-on-oct-13-2026',
    quote: 'will report its third quarter 2026 earnings results on Tuesday, Oct. 13, 2026, at approximately 7:00 a.m. Eastern time',
    note: 'Business Wire 2026-10-05 (Wells Fargo 뉴스룸). 통화 10:00am ET.',
  },
  {
    ticker: 'WFC', date: '2027-01-14', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-02-20', verifiedAt: '2026-12-18T11:30:00Z',
    sourceUrl: 'https://newsroom.wf.com/news-releases/news-details/2026/Wells-Fargo-Updates-2026-Earnings-Release-Date-Information/default.aspx',
    checkUrl: 'https://markets.financialcontent.com/talkmarkets/article/bizwire-2026-2-20-wells-fargo-updates-2026-earnings-release-date-information',
    quote: 'Fourth Quarter 2026 – Thursday, Jan. 14, 2027',
    note: 'Business Wire 2026-02-20(Wells Fargo 뉴스룸, 원문 403 → 사본) «financial results will be released at approximately 7:00 a.m. Eastern time» · 통화 10:00am ET. 12/18 FMP amc 오류 덮기.',
  },
  {
    ticker: 'WMT', date: '2026-11-19', hour: 'bmo', sourceKind: 'ir-site', announcedOn: '', verifiedAt: '2026-10-07T16:55:00Z',
    sourceUrl: 'https://corporate.walmart.com/news/events/fy2027-q3-earnings-release',
    quote: 'FY2027 Q3 Earnings Release Nov. 19, 2026 | 7:00 a.m. US/Central',
  },
  {
    ticker: 'XOM', date: '2026-10-30', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-10-30', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/2115436/000211543626000018/livef8k3q26991.htm',
    quote: 'October 30, 2026 - ExxonMobil Holdings Corporation today announced third -quarter 2026',
    note: '실적 보도자료(8-K 첨부 99) 원문 — EDGAR 접수 2026-10-30 06:32 EDT → 장 시작 전.',
  },
  {
    ticker: 'XYZ', date: '2026-11-03', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-10-02', verifiedAt: '2026-11-03T19:15:00Z',
    sourceUrl: 'https://www.financialcontent.com/article/bizwire-2026-10-2-block-to-announce-third-quarter-2026-results',
    quote: 'will release financial results for the third quarter of 2026 on Tuesday, November 3, 2026, after market close',
    note: 'Business Wire 사본. 통화 2:00pm PT(5:00pm ET).',
  },
  {
    ticker: 'ZS', date: '2026-11-23', hour: 'bmo', sourceKind: 'sec-8k', announcedOn: '2026-11-23', verifiedAt: '2026-11-26T03:20:00Z',
    sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1713683/000119312526470942/d255961dex991.htm',
    quote: 'will not be holding its previously scheduled conference call',
    note: '실적 보도자료(8-K 첨부 99.1) 원문 — EDGAR 접수 2026-11-23 07:33 EST → 장 시작 전. CrowdStrike 인수 합의와 함께 발표, 실적 통화 취소.',
  },
];

/**
 * 확인했으나 회사가 아직 날짜를 공지하지 않은 종목(2026-10-07 확인) — 날짜는 FMP 추정 그대로 두고 «예정» 표식만 단다.
 *   근거: 회사 IR 이벤트 피드·보도자료 목록·IR 캘린더에 3분기(회계 분기) 발표 일정이 아직 없음 + Wall Street Horizon UNCONFIRMED(MSFT·META·AMZN·MU·PLTR).
 *   NVDA: Wall Street Horizon 은 11/17 «CONFIRMED» 이지만 NVIDIA IR 이벤트 피드에 3분기 일정이 없고(작년엔 10/29 에 공지) 항상 수요일(11/18)에 발표해 FMP 와 갈린다 — 회사 공지 전으로 둔다.
 */
export const PENDING_EARNINGS: PendingEarnings[] = [
  // 12/25 확인 — 4분기 발표일을 회사가 아직 공지하지 않음(보도자료·IR 검색 2회). 1/4 재확인: 공지됐으면 CONFIRMED 로 옮긴다.
  { ticker: 'AAPL', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'ABT', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'APD', checkedAt: '2026-12-25T03:45:00Z', until: '2027-02-05' },
  { ticker: 'ASML', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'BA', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'BLK', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'CL', checkedAt: '2026-12-25T03:45:00Z', until: '2027-02-05' },
  { ticker: 'CVX', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'DHR', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'DOW', checkedAt: '2026-12-25T03:45:00Z', until: '2027-02-05' },
  { ticker: 'FCX', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'IBM', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'INTC', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'ISRG', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'KMB', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'LMT', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'LRCX', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'MA', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'META', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'MSFT', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'NEE', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'NOW', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'RTX', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'SBUX', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'SHW', checkedAt: '2026-12-25T03:45:00Z', until: '2027-02-05' },
  { ticker: 'SOFI', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'SPCX', checkedAt: '2026-12-25T03:45:00Z', until: '2027-02-05' },
  { ticker: 'TER', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'TSLA', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'TXN', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'UNP', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'UPS', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'V', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'VZ', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
  { ticker: 'XOM', checkedAt: '2026-12-25T01:45:00Z', until: '2027-02-05' },
];

/**
 * [11/26] 목록 «남은 기간» 경보 — 11/9 뒤로 목록이 안 늘어 11/20~ 발표가 0 이 됐고, 채점표·실적 반응 크론·실적 결과 알림이 6일간 조용히 멈췄다.
 *   경보(둘 중 하나라도): ① 목록의 가장 늦은 미래 발표일이 오늘(ET)부터 `days`일 안(그 뒤가 비어 간다) ② 다음 `days`일(오늘 포함) 안 발표가 0.
 *   크론 /api/cron/earnings-actuals 가 회차마다 운영 로그에 남기고(응답 listRunway), 바깥 점검(live-guard blank-guard)도 같은 기준으로 본다.
 *   시각(bmo/amc)이 빈 항목도 «발표 일정»으로 센다(목록 갱신 여부를 보는 것이라). 순수 함수.
 */
export interface ListRunway { today: string; lastFuture: string | null; nextWindowCount: number; alerts: Array<'runway_short' | 'none_in_window'> }
export function confirmedListRunway(todayEt: string, list: ReadonlyArray<{ date: string }> = CONFIRMED_EARNINGS, days = 7): ListRunway {
  const future = list.map((c) => c.date).filter((d) => YMD.test(d) && d >= todayEt).sort();
  const lastFuture = future.length ? future[future.length - 1] : null;
  const nextWindowCount = future.filter((d) => (daysBetweenYmd(todayEt, d) ?? Infinity) < days).length;
  const alerts: ListRunway['alerts'] = [];
  if (!lastFuture || (daysBetweenYmd(todayEt, lastFuture) ?? 0) < days) alerts.push('runway_short');
  if (nextWindowCount === 0) alerts.push('none_in_window');
  return { today: todayEt, lastFuture, nextWindowCount, alerts };
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const TICKER = /^[A-Z][A-Z0-9.]{0,5}$/;

/** 같은 발표로 보는 날짜 폭(±일) — FMP 추정이 가장 크게 어긋난 것이 7일(INTC·TSLA)이고, 다음 분기는 약 90일 뒤라 겹치지 않는다 */
export const SAME_EVENT_WINDOW_DAYS = 30;

/** 덮을 행의 최소 모양 — 서비스의 EarningsRow 가 이 모양을 만족한다 */
export interface OverlayRow {
  confirmedEtTime?: string;
  ticker: string;
  date: string;
  hour: string;
}

export interface OverlayResult<R extends OverlayRow> {
  rows: Array<R & { dateStatus?: DateStatus; dateFrom?: string }>;
  /** 날짜를 바꾼 행 */
  repaired: Array<{ ticker: string; from: string; to: string }>;
  /** FMP 에 행이 없어 새로 넣은 종목 */
  added: string[];
  /** 회사 공지로 확정 표식을 단 행 수(날짜가 같아 그대로인 것 포함) */
  confirmed: number;
  /** «예정» 표식을 단 행 수 */
  est: number;
}

function validConfirmed(c: ConfirmedEarnings): boolean {
  return !!c && TICKER.test(String(c.ticker)) && YMD.test(String(c.date)) && (c.hour === 'amc' || c.hour === 'bmo' || c.hour === '');
}

/**
 * 캘린더 행에 회사 공지를 입힌다 — 순수 함수(입력 배열·행을 바꾸지 않는다).
 *   todayET: 미국 동부 시장 날짜(marketCalendar.etDateOf) — 이보다 앞선 공지 항목·만료된 «예정» 은 쓰지 않는다
 *   universe: 주면 그 안의 종목만 넣는다(행이 없을 때 새로 만드는 경우의 안전판)
 */
export function applyConfirmedEarnings<R extends OverlayRow>(
  rows: R[],
  todayET: string,
  opts: { confirmed?: ConfirmedEarnings[]; pending?: PendingEarnings[]; universe?: Set<string> | null } = {},
): OverlayResult<R> {
  const confirmed = opts.confirmed ?? CONFIRMED_EARNINGS;
  const pending = opts.pending ?? PENDING_EARNINGS;
  const universe = opts.universe ?? null;
  const out: Array<(R & { dateStatus?: DateStatus; dateFrom?: string }) | null> = (rows || []).slice();
  const repaired: OverlayResult<R>['repaired'] = [];
  const added: string[] = [];
  const handled = new Set<string>();

  for (const c of confirmed) {
    if (!validConfirmed(c)) continue;
    if (c.date < todayET) continue;                       // 이미 지난 일정 — 실제 발표 뒤의 값은 원천이 안다
    if (universe && !universe.has(c.ticker)) continue;
    handled.add(c.ticker);

    // 같은 종목의 행 중 ±WINDOW 안의 것 = 같은 분기의 같은 발표(FMP 추정/반영 지연)
    const near: Array<{ i: number; abs: number; date: string }> = [];
    for (let i = 0; i < out.length; i++) {
      const r = out[i];
      if (!r || r.ticker !== c.ticker) continue;
      const d = daysBetweenYmd(c.date, r.date);
      if (d == null || Math.abs(d) > SAME_EVENT_WINDOW_DAYS) continue;
      near.push({ i, abs: Math.abs(d), date: r.date });
    }
    if (!near.length) {
      // FMP 에 그 발표 행이 없다 — 회사가 공지한 일정이므로 행을 만든다(숫자 칸은 비워 둔다: 지어내지 않는다)
      out.push({
        ticker: c.ticker, date: c.date, hour: c.hour,
        epsEstimate: null, revenueEstimate: null, quarter: null, year: null,
        ...(c.etTime && { confirmedEtTime: c.etTime }),
        dateStatus: 'confirmed',
      } as unknown as R & { dateStatus: DateStatus });
      added.push(c.ticker);
      continue;
    }
    // 가장 가까운 행 하나만 남긴다(같으면 이른 날짜) — 나머지 ±WINDOW 행은 같은 발표의 중복이라 뺀다
    near.sort((a, b) => a.abs - b.abs || a.date.localeCompare(b.date));
    const keep = near[0];
    const r0 = out[keep.i]!;
    const sameDate = r0.date === c.date;
    const next: R & { dateStatus?: DateStatus; dateFrom?: string } = {
      ...r0,
      date: c.date,
      // 날짜가 바뀌면 옛 날짜로 채운 시각(Finnhub)은 이 발표의 것이 아니다 → 회사 공지 시각, 없으면 비운다
      hour: c.hour || (sameDate ? String(r0.hour || '') : ''),
      ...(c.etTime && { confirmedEtTime: c.etTime }),
      dateStatus: 'confirmed',
    };
    if (!sameDate) {
      next.dateFrom = (r0 as { dateFrom?: string }).dateFrom ?? r0.date;
      repaired.push({ ticker: c.ticker, from: r0.date, to: c.date });
    }
    out[keep.i] = next;
    for (let k = 1; k < near.length; k++) out[near[k].i] = null;
  }

  // «예정» 표식 — 회사 공지로 덮이지 않은 종목의 «오늘 이후 첫 행»
  let est = 0;
  for (const p of pending) {
    if (!p || !TICKER.test(String(p.ticker)) || handled.has(p.ticker)) continue;
    if (!YMD.test(String(p.until)) || p.until < todayET) continue;       // 만료 — 표식이 저절로 사라진다
    let best = -1;
    for (let i = 0; i < out.length; i++) {
      const r = out[i];
      if (!r || r.ticker !== p.ticker || !YMD.test(String(r.date)) || r.date < todayET) continue;
      if (best < 0 || r.date < out[best]!.date) best = i;
    }
    if (best >= 0) { out[best] = { ...out[best]!, dateStatus: 'est' }; est += 1; }
  }

  const rowsOut = out.filter((r): r is R & { dateStatus?: DateStatus; dateFrom?: string } => r != null);
  rowsOut.sort((a, b) => (a.date === b.date ? a.ticker.localeCompare(b.ticker) : a.date.localeCompare(b.date)));
  const confirmedRows = rowsOut.filter((r) => r.dateStatus === 'confirmed').length;
  return { rows: rowsOut, repaired, added, confirmed: confirmedRows, est };
}
