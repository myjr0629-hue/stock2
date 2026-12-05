// 마지막 회의일(ET). 연준 공표 달력 2026-12-06 확인.
// https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
// https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm
// 2027년 10월 회의는 Monetary Policy Strategy Meeting으로 금리 결정 일정에서 제외.
export const FOMC_DECISIONS = [
  '2026-12-09',
  '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09',
  '2027-07-28', '2027-09-15', '2027-11-17',
] as const;
