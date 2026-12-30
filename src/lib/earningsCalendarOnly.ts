// ============================================================================
// «캘린더 표시 전용» 대형주 회사 공지 일정 (2026-10-31 · TRACKER T40)
//
// ★ 왜 — 앱 실적 캘린더·웹 실적 주간은 공통 유니버스(섹터 맵 + 인텔 10섹터, 167종목) 밖 종목을 버린다.
//   그래서 SHOP(11/3 장전) 같은 대형주 발표가 두 화면에서 빠졌다(조사: codex/out/earnings-cal-shop-missing-1031.md).
//
// ★ 범위 — 이 목록은 «두 화면의 표시»에만 쓴다:
//   · 앱 실적 캘린더: /api/market/earnings-calendar?scope=calendar 응답에만 행을 덧붙인다(scope 없는 호출 = 기존 응답 그대로).
//   · 웹 실적 주간: getEarningsWeek({ calendarOnly: true }) — 실적 주간 페이지·메타·OG 만. 공유 랜딩·SEO 티커(readOnly 기본 호출)는 그대로.
//   · 공통 유니버스·CONFIRMED_EARNINGS 는 바꾸지 않는다 — 종목 상세·Command·랭킹·공유 랜딩·영수증(실제 반응) 크론·
//     AI 브리프·오늘 볼 것·알림은 이 목록을 읽지 않는다(공급사 호출·AI 비용 증가 0).
//   · 행에는 날짜·장전/장후 + 저장본에 있으면 추정치(2026-12-31, 캘린더 원본의 pageRows)·예상 변동폭만 — 없으면 비워 둔다(화면 기존 «—» 규칙).
//   · 캘린더 캐시(market:earnings-calendar:v4) 형식·키는 그대로다. 출구에서 덧붙이므로 옛 캐시에도 배포 즉시 보이고,
//     덧붙이기가 실패하면 기존 응답 그대로다.
//
// ★ 갱신 — 공통 목록(earningsConfirmed.ts)과 같은 근거 규칙(회사 공지 원문 URL·원문 문장·확인 시각). 지난 항목은 출구가 무시한다.
//   공통 유니버스에 들어온 종목은 여기서 지운다(남아 있어도 출구가 건너뛴다 — 공통 경로가 다룬다).
// 순수 함수만 둔다(서버·시험 공용). 비밀값 금지.
// ============================================================================

import { applyConfirmedEarnings, type ConfirmedEarnings, type OverlayRow } from './earningsConfirmed';
import { selectWeekEntries } from './earningsWeek';

/** 티커 알파벳순. 확인: 2026-10-31 04:2x UTC 원문 직접 GET 200(ET 는 IR PDF 403 → Business Wire 사본 200).
 *  2026-12-06 추가(12/7 주간 대형주가 앱 캘린더에서 빠짐): ADBE·AZO·CASY·CIEN·SNPS·SUNB — 회사 일정 공지 원문.
 *  2026-12-26 추가(종목 실적 화면이 «추정»으로 나오던 1월 발표 24종목): 회사 공지 원문의 날짜 문장을 대조. 통화 날짜만 공지한 DAL·HAL 은 뺐다. */
export const CALENDAR_ONLY_EARNINGS: ConfirmedEarnings[] = [
  {
    ticker: 'ADBE', date: '2026-12-09', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-11-30', verifiedAt: '2026-12-06T09:19:45Z',
    sourceUrl: 'https://www.businesswire.com/news/home/20261130782590/en/Adobe-to-Announce-Q4-FY2026-Earnings-Results-on-Dec.-9-2026',
    checkUrl: 'https://finviz.com/news/428037/adobe-to-announce-q4-fy2026-earnings-results-on-dec-9-2026',
    quote: 'after the market closes on Wednesday, Dec. 9, 2026',
  },
  {
    ticker: 'ADP', date: '2027-01-27', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-21', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investors.adp.com/news/news-details/2026/ADP-to-Announce-Second-Quarter-Fiscal-2027-Financial-Results-on-January-27-2027/default.aspx',
    checkUrl: 'https://www.prnewswire.com/news-releases/adp-to-announce-second-quarter-fiscal-2027-financial-results-on-january-27-2027-302971101.html',
    quote: 'before the opening of the Nasdaq on January 27, 2027.',
    note: '2026년 12월 말 종료 회계연도 2027년 2분기. 장 시작 전 발표.',
  },
  {
    ticker: 'APO', date: '2026-11-03', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-09-29', verifiedAt: '2026-10-31T04:21:00Z',
    sourceUrl: 'https://ir.apollo.com/news-events/press-releases/detail/652/apollo-to-announce-third-quarter-2026-financial-results-on',
    quote: 'on Tuesday, November 3, 2026, before the opening of trading on the New York Stock Exchange',
  },
  {
    ticker: 'ARE', date: '2027-01-25', hour: 'amc', callEtTime: '14:00', sourceKind: 'company-pr', announcedOn: '2026-12-09', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/alexandria-real-estate-equities-inc-to-hold-its-fourth-quarter-and-year-end-2026-operating-and-financial-results-conference-call-and-webcast-on-january-26-2027-302960897.html',
    quote: 'after the market closes on Monday, January 25, 2027.',
    note: '장 마감 후 발표. 통화는 다음 날 1월 26일.',
  },
  {
    ticker: 'AZO', date: '2026-12-08', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-11-11', verifiedAt: '2026-12-06T09:19:43Z',
    sourceUrl: 'https://investors.autozone.com/news-releases/news-release-details/autozone-release-first-quarter-fiscal-2027-earnings-december-8',
    checkUrl: 'https://finviz.com/news/421287/autozone-to-release-first-quarter-fiscal-2027-earnings-december-8-2026',
    quote: 'before market open on Tuesday, December 8, 2026',
  },
  {
    ticker: 'BNY', date: '2027-01-15', hour: 'bmo', callEtTime: '11:00', sourceKind: 'company-pr', announcedOn: '2026-08-04', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://www.bny.com/corporate/global/en/about-us/newsroom/press-release/bny-announces-conference-calls-to-review-earnings-in-2027-130473.html',
    quote: 'Fourth Quarter 2026 – Friday, January 15',
    note: '회사가 공지한 결과 공개 시각 06:30 ET. 2027년 연간 일정 공지. IR에도 2027년 1월 15일 명시.',
  },
  {
    ticker: 'CASY', date: '2026-12-08', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-11-17', verifiedAt: '2026-12-06T09:19:43Z',
    sourceUrl: 'https://investor.caseys.com/news-releases/news-release-details/caseys-announces-timing-second-quarter-earnings-release-and-5',
    checkUrl: 'https://finviz.com/news/424238/caseys-announces-timing-of-second-quarter-earnings-release-and-conference-call',
    quote: 'will issue second quarter 2027 results after the market closes on December 8',
  },
  {
    ticker: 'CFG', date: '2027-01-15', hour: 'bmo', callEtTime: '09:00', sourceKind: 'company-pr', announcedOn: '2026-12-16', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.citizensbank.com/about-us/newsroom/latest-news/2026/2026-12-16-140601119.aspx',
    quote: 'will report its fourth quarter and full year 2026 earnings on January 15, 2027.',
    note: '12월 재공지로 날짜 확인. 1월 14일 변경 공지에 발표 시각 06:20 ET 명시.',
  },
  {
    ticker: 'CIEN', date: '2026-12-10', hour: 'bmo', sourceKind: 'company-pr', announcedOn: '2026-11-12', verifiedAt: '2026-12-06T09:19:43Z',
    sourceUrl: 'https://investor.ciena.com/news/news-details/2026/Ciena-Announces-Reporting-Date-and-Web-Broadcast-for-Fiscal-Fourth-Quarter-and-Year-End-2026-Results/default.aspx',
    checkUrl: 'https://finviz.com/news/421814/ciena-announces-reporting-date-and-web-broadcast-for-fiscal-fourth-quarter-and-year-end-2026-results',
    quote: 'on Thursday, December 10, 2026, before the open of the U.S. financial markets',
  },
  {
    ticker: 'COF', date: '2027-01-26', hour: 'amc', callEtTime: '17:00', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://markets.ft.markitdigital.com/data/announce/full?dockey=600-202612171600BIZWIRE_USPRX____20261217_BW631823-1',
    checkUrl: 'https://investingnews.com/capital-one-financial-corporation-to-webcast-conference-call-on-fourth-quarter-2026-earnings/',
    quote: 'On Tuesday, January 26, 2027, at approximately 4:05 p.m. Eastern Time',
    note: '장 마감 후 약 16:05 ET 발표.',
  },
  {
    ticker: 'DHI', date: '2027-01-19', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-14', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.drhorton.com/news-and-events/press-releases/2026/12-14-2026-140008210',
    checkUrl: 'https://6ix.com/news/dr-horton-inc-to-release-2027-first-quarter-earnings-on-january-19-2027',
    quote: 'on Tuesday, January 19, 2027 before the market opens.',
    note: 'FY2027 1분기. 2026년 12월 31일 종료 분기.',
  },
  {
    ticker: 'ET', date: '2026-11-03', hour: 'bmo', callEtTime: '09:00', sourceKind: 'company-pr', announcedOn: '2026-10-01', verifiedAt: '2026-10-31T04:25:00Z',
    sourceUrl: 'https://ir.energytransfer.com/node/52586/pdf',
    checkUrl: 'https://finviz.com/news/397949/energy-transfer-announces-third-quarter-2026-earnings-release-and-earnings-call-timing',
    quote: 'plans to release earnings for the third quarter of 2026 on Tuesday, November 3, 2026, before the market opens',
    note: 'Business Wire 2026-10-01. IR PDF 는 봇 차단(403) — checkUrl 은 같은 Business Wire 원문 사본.',
  },
  {
    ticker: 'FAST', date: '2027-01-19', hour: 'bmo', sourceKind: 'ir-site', announcedOn: '2026-12-04', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://s25.q4cdn.com/185498701/files/doc_news/2026/11/11-2026-sales-numbers-F.pdf',
    quote: 'Next earnings release date: Tuesday, January 19, 2027 at 6:00 AM (central time)',
    note: '회사가 공지한 결과 공개 시각 07:00 ET. 회사 11월 매출 공지 PDF 마지막 부분에 다음 실적 발표일 명시.',
  },
  {
    ticker: 'GM', date: '2027-01-27', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-09-15', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.gm.com/news-releases/news-release-details/gm-announces-third-quarter-2026-earnings-conference-call-details',
    quote: 'fourth quarter earnings announcement is scheduled for Wednesday, January 27, 2027',
    note: '회사가 공지한 결과 공개 시각 06:30 ET. 9월 공지에서 발표일 확인. 4분기 공식 IR 상세 페이지에서 발표 예정 시각과 통화 시각 확인.',
  },
  {
    ticker: 'KEY', date: '2027-01-20', hour: 'bmo', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2025-05-12', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.key.com/press-releases/news-details/2025/KEYCORP-ANNOUNCES-2026-QUARTERLY-EARNINGS-CONFERENCE-CALL-DATES/default.aspx',
    quote: 'Fourth quarter 2026 – Wednesday, January 20th, 2027 at 10 a.m. ET',
    note: '연간 일정 공지에서 모든 해당 날짜의 장 시작 전 발표를 별도 명시.',
  },
  {
    ticker: 'KMI', date: '2027-01-20', hour: '', sourceKind: 'company-pr', announcedOn: '2026-12-08', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://ir.kindermorgan.com/news/news-details/2026/Kinder-Morgan-Announces-2027-Financial-Outlook/default.aspx',
    checkUrl: 'https://6ix.com/news/kinder-morgan-announces-2027-financial-outlook',
    quote: 'the issuance of fourth-quarter 2026 earnings on January 20, 2027.',
    note: '2027년 재무 전망 공지 본문에 발표일 명시. 발표 시각 미기재.',
  },
  {
    ticker: 'MET', date: '2026-11-04', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-10-07', verifiedAt: '2026-10-31T04:25:00Z',
    sourceUrl: 'https://www.metlife.com/about-us/newsroom/2026/october/metlife-to-announce-third-quarter-2026-results/',
    quote: 'will release its third quarter 2026 financial results on Wednesday, November 4, 2026, after the market closes',
    note: '실적 통화는 11/5 09:00 ET(발표 시각 아님).',
  },
  {
    ticker: 'MSCI', date: '2027-01-26', hour: '', callEtTime: '11:00', sourceKind: 'company-pr', announcedOn: '2026-04-06', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://ir.msci.com/news-releases/news-release-details/msci-announces-2026-quarterly-earnings-reporting-dates',
    quote: 'Fourth Quarter 2026 – Tuesday, January 26, 2027 at 11:00 a.m. Eastern Time',
    note: '연간 실적 발표 일정 공지. 발표 시간대 별도 명시 없음.',
  },
  {
    ticker: 'MTB', date: '2027-01-19', hour: 'bmo', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-12-21', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://newsroom.mtb.com/2026-12-21-M-T-Bank-Corporation-Announces-Fourth-Quarter-2026-Earnings-Release-and-Conference-Call',
    checkUrl: 'https://markets.ft.markitdigital.com/data/announce/detail?dockey=600-202612210737PR_NEWS_USPRX____NY24682-1',
    quote: 'before the market opens on Tuesday, January 19, 2027.',
    note: '장 시작 전 발표 명시.',
  },
  {
    ticker: 'NOC', date: '2027-01-26', hour: 'bmo', callEtTime: '09:30', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.northropgrumman.com/news-releases/news-release-details/northrop-grumman-announces-date-fourth-quarter-and-full-year-0',
    quote: 'on Tuesday, January 26, 2027, prior to the market opening.',
    note: '장 시작 전 발표 명시.',
  },
  {
    ticker: 'NTRS', date: '2027-01-21', hour: 'bmo', callEtTime: '09:00', sourceKind: 'company-pr', announcedOn: '2026-12-21', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://markets.ft.markitdigital.com/data/announce/detail?dockey=600-202612211647BIZWIRE_USPRX____20261221_BW412002-1',
    checkUrl: 'https://6ix.com/news/northern-trust-corporation-to-webcast-fourth-quarter-2026-earnings-conference-call',
    quote: 'on Thursday, January 21, 2027.',
    note: '당일 오전 실적 발표 후 08:00 CT에 통화한다고 명시.',
  },
  {
    ticker: 'NUE', date: '2027-01-27', hour: 'amc', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investors.nucor.com/news/news-details/2026/Nucor-Announces-Guidance-for-the-Fourth-Quarter-of-2026-Earnings/default.aspx',
    checkUrl: 'https://www.prnewswire.com/news-releases/nucor-announces-guidance-for-the-fourth-quarter-of-2026-earnings-302970114.html',
    quote: 'release its earnings after the markets close on Wednesday, January 27, 2027',
    note: '장 마감 후 발표. 통화는 다음 날 1월 28일.',
  },
  {
    ticker: 'PHM', date: '2027-01-28', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-12-03', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://pultegroup.com/investor-relations/news/news-details/2026/PulteGroups-Fourth-Quarter-2026-Earnings-Release-and-Webcast-Conference-Call-Scheduled-for-January-28-2027/default.aspx',
    checkUrl: 'https://newsroom.pultegroupinc.com/277296-pultegroup-s-fourth-quarter-2026-earnings-release-and-webcast-conference-call-scheduled-for-january-28-2027/',
    quote: 'before the market opens on Thursday, January 28, 2027.',
    note: '장 시작 전 발표 명시.',
  },
  {
    ticker: 'PKG', date: '2027-01-26', hour: 'amc', callEtTime: '09:00', sourceKind: 'company-pr', announcedOn: '2026-12-17', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://packagingcorporationofamerica.gcs-web.com/news-releases/news-release-details/packaging-corporation-america-schedules-conference-call-85',
    quote: 'will be released after the market closes on Tuesday, January 26, 2027.',
    note: '장 마감 후 발표. 통화는 다음 날 1월 27일.',
  },
  {
    ticker: 'PNC', date: '2027-01-15', hour: 'bmo', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-12-04', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.pnc.com/news-events/financial-press-releases/detail/707/the-pnc-financial-services-group-announces-fourth-quarter-and-full-year-2026-earnings-conference-call-details',
    checkUrl: 'https://www.prnewswire.com/news-releases/the-pnc-financial-services-group-announces-fourth-quarter-and-full-year-2026-earnings-conference-call-details-302957999.html',
    quote: 'at approximately 6:30 a.m. (ET), Friday, Jan. 15, 2027.',
    note: '발표 시각은 약 06:30 ET.',
  },
  {
    ticker: 'RF', date: '2027-01-22', hour: 'bmo', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-12-18', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://ir.regions.com/news-events/press-releases/news-details/2026/Regions-Financial-Corp--to-Announce-Fourth-Quarter-and-Full-Year-2026-Financial-Results-on-Jan--22-2027/default.aspx',
    checkUrl: 'https://6ix.com/news/regions-financial-corp-to-announce-fourth-quarter-and-full-year-2026-financial-results-on-jan-22-2027',
    quote: 'financial results on Friday, Jan. 22, 2027.',
    note: '장 시작 전 보도자료 공개 명시.',
  },
  {
    ticker: 'SHOP', date: '2026-11-03', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-10-06', verifiedAt: '2026-10-31T04:21:00Z',
    sourceUrl: 'https://www.shopify.com/news/shopify-q3-2026-financial-advisory',
    quote: 'before markets open on Tuesday, November 3, 2026',
  },
  {
    ticker: 'SNPS', date: '2026-12-08', hour: 'amc', sourceKind: 'company-pr', announcedOn: '2026-11-05', verifiedAt: '2026-12-06T09:18:57Z',
    sourceUrl: 'https://news.synopsys.com/2026-11-05-Synopsys-Announces-Earnings-Release-Date-For-Fourth-Quarter-and-Fiscal-Year-2026',
    quote: 'on Tuesday, Dec. 8, 2026, after market close',
  },
  {
    ticker: 'STT', date: '2027-01-15', hour: 'bmo', callEtTime: '10:00', sourceKind: 'company-pr', announcedOn: '2026-12-18', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investors.statestreet.com/investor-news-events/press-releases/news-details/2026/State-Street-Corporation-to-Report-Fourth-Quarter-and-Full-Year-2026-Financial-Results-and-Host-Conference-Call-Webcast-on-January-15/default.aspx',
    checkUrl: 'https://investingnews.com/state-street-corporation-to-report-fourth-quarter-and-full-year-2026-financial-results-and-host-conference-call-webcast-on-january-15/',
    quote: 'on Friday, January 15, 2027 at approximately 7:30 a.m. ET.',
    note: '회사가 공지한 결과 공개 시각 07:30 ET. 12월 18일 상세 공지 확인.',
  },
  {
    ticker: 'STZ', date: '2027-01-06', hour: 'amc', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-12-10', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://ir.cbrands.com/news-events/press-releases/detail/349/constellation-brands-to-report-third-quarter-fiscal-2027-financial-results-on-january-6-2027-after-market-close-and-host-conference-call-on-january-7-2027-at-8-00-am-et',
    quote: 'on Wednesday, January 6, 2027, after the close of the U.S. markets',
    note: 'FY2027 3분기. 통화는 다음 날 1월 7일 08:00 ET.',
  },
  {
    ticker: 'SUNB', date: '2026-12-08', hour: 'bmo', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-11-11', verifiedAt: '2026-12-06T09:18:57Z',
    sourceUrl: 'https://ir.sunbeltrentals.com/news-events/press-releases/detail/171/sunbelt-rentals-to-announce-second-quarter-fiscal-year-2027-results-on-december-8-2026',
    quote: 'Tuesday, December 8, 2026, at 8:30 a.m. ET',
    note: '08:30 ET 는 통화 시각 — 회사가 통화 전에 결과를 게시한다고 공지(장전).',
  },
  {
    ticker: 'TFC', date: '2027-01-20', hour: 'bmo', callEtTime: '08:00', sourceKind: 'company-pr', announcedOn: '2026-12-21', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://www.prnewswire.com/news-releases/truist-announces-fourth-quarter-2026-earnings-call-details-302972341.html',
    checkUrl: 'https://6ix.com/news/truist-announces-fourth-quarter-2026-earnings-call-details',
    quote: 'before the market opens on Wednesday, Jan. 20, 2027.',
    note: '12월 21일 상세 공지 확인.',
  },
  {
    ticker: 'TRI', date: '2026-11-03', hour: '', callEtTime: '08:30', sourceKind: 'company-pr', announcedOn: '2026-09-29', verifiedAt: '2026-10-31T04:21:00Z',
    sourceUrl: 'https://www.thomsonreuters.com/en/press-releases/2026/september/thomson-reuters-third-quarter-2026-earnings-announcement-and-webcast-scheduled-for-november-3-2026',
    quote: 'its third-quarter 2026 earnings will be issued via news release on Tuesday, November 3, 2026',
    note: '공지에 결과 공개의 장전/장후 구분이 없다(08:30 은 통화 시각) — hour 는 비워 둔다.',
  },
  {
    ticker: 'TRV', date: '2027-01-21', hour: 'bmo', callEtTime: '09:00', sourceKind: 'ir-site', announcedOn: '2026-12-14', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://investor.travelers.com/events-and-presentations/event-details/2027/Q4-2026-Quarterly-Results-Conference-Call/default.aspx',
    quote: 'January 21, 2027 9:00 AM ET',
    note: 'IR에서 연도 확인. 12월 14일 회사 공지에 당일 오전 9시 통화보다 앞서 발표한다고 명시.',
  },
  {
    ticker: 'USB', date: '2027-01-15', hour: 'bmo', callEtTime: '12:00', sourceKind: 'company-pr', announcedOn: '2026-11-24', verifiedAt: '2026-12-26T07:49:00Z',
    sourceUrl: 'https://ir.usbank.com/news-events/news/news-details/2026/U-S--Bancorp-Updates-Date-and-Time-of-Fourth-Quarter-Earnings-Conference-Call/default.aspx',
    checkUrl: 'https://investingnews.com/u-s-bancorp-updates-date-and-time-of-fourth-quarter-earnings-conference-call/',
    quote: 'on Friday, Jan. 15, 2027 before the market opens on the NYSE.',
    note: '기존 1월 19일에서 변경. 통화 11:00 CT는 12:00 ET.',
  },
];

/**
 * 표시에 쓸 항목 — 공통 유니버스·공통 공지 목록에 이미 있는 종목은 뺀다(공통 경로가 다룬다 · 중복 행 방지).
 */
export function calendarOnlyEntries(
  common: Set<string>,
  commonConfirmed: readonly ConfirmedEarnings[],
  list: readonly ConfirmedEarnings[] = CALENDAR_ONLY_EARNINGS,
): ConfirmedEarnings[] {
  const confirmedTickers = new Set(commonConfirmed.map((c) => c.ticker));
  return list.filter((c) => c && !common.has(c.ticker) && !confirmedTickers.has(c.ticker));
}

/**
 * 앱 실적 캘린더 — 공통 행(덮기 끝난 것)에 캘린더 전용 행을 덧붙인다. 순수 함수(입력 행을 바꾸지 않는다).
 *   기존 행은 객체째 그대로 둔다(값·순서 규칙 보존). 새 행은 applyConfirmedEarnings 가 «원천에 행이 없을 때» 만드는 모양 그대로
 *   (숫자 칸 null · dateStatus 'confirmed'). 이미 같은 종목 행이 있으면 덧붙이지 않는다.
 *   정렬은 공통 출구와 같은 규칙(날짜 → 티커).
 */
export function withCalendarOnlyRows<R extends OverlayRow>(
  rows: R[],
  todayET: string,
  entries: readonly ConfirmedEarnings[],
): { rows: R[]; added: string[] } {
  const have = new Set((rows || []).map((r) => r?.ticker));
  const todo = entries.filter((c) => !have.has(c.ticker));
  if (!todo.length) return { rows, added: [] };
  const made = applyConfirmedEarnings([] as R[], todayET, { confirmed: todo.slice(), pending: [], universe: null });
  if (!made.added.length) return { rows, added: [] };
  // 기존 행의 상대 순서는 건드리지 않는다 — 새 행만 (날짜 → 티커) 자리에 끼운다.
  const out = (rows || []).slice();
  const after = (a: OverlayRow, b: OverlayRow) => (a.date === b.date ? a.ticker.localeCompare(b.ticker) > 0 : a.date > b.date);
  for (const n of made.rows as R[]) {
    const i = out.findIndex((r) => after(r, n));
    if (i < 0) out.push(n); else out.splice(i, 0, n);
  }
  return { rows: out, added: made.added };
}

/** 웹 실적 주간 — 그 주의 캘린더 전용 항목(정렬은 selectWeekEntries 와 같다) */
export function calendarOnlyWeekEntries(entries: readonly ConfirmedEarnings[], start: string, end: string): ConfirmedEarnings[] {
  return selectWeekEntries(entries, start, end);
}
