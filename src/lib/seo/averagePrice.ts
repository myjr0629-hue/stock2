// All money is in USD. The cost of the existing position already includes any past fees.
type Value = string | number;
type Holding = { shares: Value; average: Value; current?: Value; feePct?: Value };
export type Purchase = { price: Value; shares: Value };
export const MAX_PURCHASES = 5;

export function readAmount(value: Value, allowZero = false): number | null {
  if (typeof value === 'string' && !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$|^\.\d+$/.test(value.trim())) return null;
  const n = typeof value === 'string' ? Number(value.replace(/,/g, '')) : value;
  return Number.isFinite(n) && n <= 1e12 && (n > 0 || (allowZero && n === 0)) ? n : null;
}

export function averagePrice({ shares, average, current = '', feePct = 0, purchases }: Holding & { purchases: Purchase[] }) {
  const held = readAmount(shares), before = readAmount(average), fee = readAmount(feePct, true);
  const quoted = String(current).trim() !== '';
  const price = quoted ? readAmount(current) : null;
  if (!held || !before || fee === null || (quoted && !price) || !purchases.length || purchases.length > MAX_PURCHASES) return null;

  let totalShares = held, subtotal = 0;
  for (const row of purchases) {
    const qty = readAmount(row.shares), unit = readAmount(row.price);
    if (!qty || !unit) return null;
    totalShares += qty;
    subtotal += qty * unit;
  }
  const addedCost = subtotal * (1 + fee / 100);
  const totalCost = held * before + addedCost;
  const newAverage = totalCost / totalShares;
  const change = newAverage - before;
  const profit = price === null ? null : price * totalShares - totalCost;
  const result = {
    newAverage, totalShares, totalCost, addedCost, change, changePct: change / before * 100,
    profit, profitPct: profit === null ? null : profit / totalCost * 100,
    recoveryPct: price === null ? null : Math.max(0, (newAverage - price) / price * 100),
  };
  return newAverage > 0 && addedCost > 0 && Object.values(result).every(n => n === null || Number.isFinite(n)) ? result : null;
}

// Represent decimal inputs in common units for the inverse. A tiny division error at
// an exact whole share (e.g. 0.3, 0.2, 0.1) would otherwise add an extra share.
export function commonUnits(values: number[]) {
  const parts = values.map(value => {
    const [mantissa, exponent = '0'] = String(value).split('e');
    const [integer, fraction = ''] = mantissa.split('.');
    return { digits: BigInt(integer + fraction), places: fraction.length - Number(exponent) };
  });
  const places = Math.max(0, ...parts.map(p => p.places));
  const scale = BigInt(10) ** BigInt(places);
  return [scale, ...parts.map(p => p.digits * BigInt(10) ** BigInt(places - p.places))];
}

/** Start with the original holding, independently of the hypothetical purchases above. */
export function sharesForTarget({ shares, average, current, feePct = 0, target }: Holding & { target: Value }):
  { fractional: number; whole: number } | 'unreachable' | null {
  const held = readAmount(shares), before = readAmount(average), price = readAmount(current ?? '');
  const goal = readAmount(target), fee = readAmount(feePct, true);
  if (!held || !before || !price || !goal || fee === null) return null;
  if (goal <= Math.min(price, before) || goal >= Math.max(price, before)) return 'unreachable';

  const [scale, q, a, p, t, f] = commonUnits([held, before, price, goal, fee]);
  const hundred = BigInt(100);
  // q × (average − target) / (target − current × (1 + fee / 100))
  const numerator = q * (a - t) * hundred;
  const denominator = (t - p) * scale * hundred - p * f;
  if (numerator * denominator <= BigInt(0)) return 'unreachable';
  const fractional = Number(numerator) / Number(denominator);
  const whole = Number(numerator / denominator + BigInt(numerator % denominator !== BigInt(0)));
  return Number.isFinite(fractional) && fractional > 0 && Number.isFinite(whole) ? { fractional, whole } : null;
}
