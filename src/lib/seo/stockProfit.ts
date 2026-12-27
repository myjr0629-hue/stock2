import { commonUnits, readAmount } from './averagePrice';

type Value = string | number;
type Trade = {
  buy: Value; shares: Value; sell: Value; buyFee?: Value; sellFee?: Value;
  dividends?: Value; buyFx?: Value; sellFx?: Value;
};

const blank = (value: Value) => !String(value).trim();
const optionalAmount = (value: Value) => blank(value) ? 0 : readAmount(value, true);
const hundred = BigInt(100);

// Very small decimal inputs can make both scaled integers exceed Number.MAX_VALUE
// even when their ratio is ordinary. Shift both decimal points before conversion.
function ratio(numerator: bigint, denominator: bigint) {
  const n = Number(numerator), d = Number(denominator);
  if (Number.isFinite(n) && Number.isFinite(d)) return n / d;
  const shift = Math.max(String(numerator).length, String(denominator).length) - 300;
  return Number(`${numerator}e-${shift}`) / Number(`${denominator}e-${shift}`);
}

export function stockProfit({ buy, shares, sell, buyFee = '', sellFee = '', dividends = '', buyFx = '', sellFx = '' }: Trade) {
  const entry = readAmount(buy), qty = readAmount(shares), exit = readAmount(sell);
  const opening = optionalAmount(buyFee), closing = optionalAmount(sellFee), paid = optionalAmount(dividends);
  if (!entry || !qty || !exit || opening === null || closing === null || closing >= 100 || paid === null) return null;

  // Keep the two cash flows in the same decimal units until after subtraction.
  const [scale, b, q, s, open, close, div] = commonUnits([entry, qty, exit, opening, closing, paid]);
  const full = hundred * scale;
  const unit = scale * scale * full;
  const cost = b * q * (full + open);
  const proceeds = s * q * (full - close) + div * scale * full;
  const gain = proceeds - cost;
  const usd = {
    invested: ratio(cost, unit),
    received: ratio(proceeds, unit),
    profit: ratio(gain, unit),
    returnPct: ratio(gain * hundred, cost),
    breakEven: Math.max(0, ratio(cost - div * scale * full, q * (full - close) * scale)),
  };
  if (!Object.values(usd).every(Number.isFinite) || !usd.invested || !usd.received) return null;

  const first = readAmount(buyFx), last = readAmount(sellFx);
  const local = first && last ? localProfit(cost, proceeds, unit, first, last) : null;
  const invalidFx = (!blank(buyFx) && !first) || (!blank(sellFx) && !last) || (!!first && !!last && !local);
  return { ...usd, local, invalidFx };
}

function localProfit(cost: bigint, proceeds: bigint, unit: bigint, first: number, last: number) {
  const [scale, buy, sell] = commonUnits([first, last]);
  const priceEffect = (proceeds - cost) * buy;
  const fxEffect = proceeds * (sell - buy);
  const profit = priceEffect + fxEffect;
  const returnPct = ratio(profit * hundred, cost * buy);
  if (!Number.isFinite(returnPct)) return null;
  return { profit, priceEffect, fxEffect, unit: unit * scale, returnPct };
}

// Won and yen are shown without decimals. Round the total once. Assign the rounding remainder to FX so the displayed amounts also add up.
export function localWhole(local: NonNullable<ReturnType<typeof localProfit>>) {
  const round = (value: bigint) => (value + (value < 0 ? -local.unit : local.unit) / BigInt(2)) / local.unit;
  const profit = round(local.profit), priceEffect = round(local.priceEffect);
  return { profit, priceEffect, fxEffect: profit - priceEffect };
}
