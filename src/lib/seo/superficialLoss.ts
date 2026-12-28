import { commonUnits, readAmount } from './averagePrice';
import { lossWindow } from './washSale';

type Amount = string | number;
type Sale = {
  saleDate: string; shares: Amount; basis: Amount; sell: Amount; purchased: Amount; held: Amount;
};

export function superficialLoss({ saleDate, shares, basis, sell, purchased, held }: Sale) {
  const window = lossWindow(saleDate);
  const qty = readAmount(shares), cost = readAmount(basis), price = readAmount(sell);
  const bought = readAmount(purchased, true), balance = readAmount(held, true);
  if (!window || !qty || !cost || !price || bought === null || balance === null) return null;

  const status = cost < price ? 'gain' : cost === price ? 'even' : 'loss';
  const matched = status === 'loss' ? Math.min(qty, bought, balance) : 0;
  // L = S × loss per share, so min(S, P, B) / S × L needs no division or intermediate rounding.
  const [scale, entry, exit, sold, affected] = commonUnits([cost, price, qty, matched]);
  const loss = entry > exit ? entry - exit : BigInt(0);
  const places = 2 * (String(scale).length - 1);
  const amount = (count: bigint) => Number(`${loss * count}e-${places}`);
  const denied = amount(affected);
  return {
    window, status, matched, totalLoss: amount(sold), denied,
    remaining: amount(sold - affected), acbAddition: denied,
  } as const;
}
