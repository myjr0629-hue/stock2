import { US_MARKET_HOLIDAYS } from '../marketCalendar';
import { isDateStr, nextTradingDate, shiftCalendarDay } from '../signals/calendar';
import { commonUnits, readAmount } from './averagePrice';

type Amount = string | number;
type Trade = {
  saleDate: string; shares: Amount; basis: Amount; sell: Amount;
  purchaseDate?: string; purchased?: Amount; price?: Amount;
};

const holidayYears = new Set([...US_MARKET_HOLIDAYS].map(day => day.slice(0, 4)));
export const validDate = (day: string) => isDateStr(day) && shiftCalendarDay(day, 0) === day;

export function lossWindow(saleDate: string) {
  if (!validDate(saleDate)) return null;
  const start = shiftCalendarDay(saleDate, -30), end = shiftCalendarDay(saleDate, 30);
  const earliest = shiftCalendarDay(saleDate, 31);
  return isDateStr(start) && isDateStr(earliest) ? { start, saleDate, end, earliest } : null;
}

export function washWindow(saleDate: string) {
  const dates = lossWindow(saleDate);
  if (!dates) return null;
  // Only the US calculator also shows a trading date.
  const { earliest } = dates, trading = nextTradingDate(dates.end);
  if (!isDateStr(trading)) return null;
  const covered = holidayYears.has(earliest.slice(0, 4)) && holidayYears.has(trading.slice(0, 4));
  return { ...dates, trading, covered };
}

export function washSale({ saleDate, shares, basis, sell, purchaseDate = '', purchased = '', price = '' }: Trade) {
  const window = washWindow(saleDate);
  const qty = readAmount(shares), cost = readAmount(basis), proceeds = readAmount(sell);
  if (!window || !qty || !cost || !proceeds) return null;
  const bought = purchaseDate ? readAmount(purchased) : 0;
  const paid = purchaseDate ? readAmount(price) : 0;
  if ((purchaseDate && !validDate(purchaseDate)) || bought === null || paid === null) return null;

  const inside = purchaseDate >= window.start && purchaseDate <= window.end;
  const matched = inside && cost > proceeds ? Math.min(qty, bought) : 0;
  // Subtract decimal prices before multiplying. Keep fractional shares in the same units.
  const [scale, entry, exit, sold, replaced, count, unitPrice] = commonUnits([cost, proceeds, qty, matched, bought, paid]);
  const places = String(scale).length - 1;
  const dollars = (amount: bigint) => Number(`${amount}e-${2 * places}`);
  const loss = entry > exit ? entry - exit : BigInt(0);
  const disallowed = loss * replaced;
  const status: 'gain' | 'even' | 'noPurchase' | 'inside' | 'outside' = cost < proceeds ? 'gain' : cost === proceeds ? 'even'
    : !purchaseDate ? 'noPurchase' : inside ? 'inside' : 'outside';
  return {
    window, status, matched, totalLoss: dollars(loss * sold), disallowed: dollars(disallowed),
    remaining: dollars(loss * (sold - replaced)),
    totalBasis: purchaseDate ? dollars(unitPrice * count + disallowed) : null,
    adjustedPerShare: matched ? Number(`${unitPrice + loss}e-${places}`) : null,
  } as const;
}
