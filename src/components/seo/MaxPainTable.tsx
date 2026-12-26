// 맥스페인 순위 화면의 «많이 찾는 종목» 표 — 값은 종목 화면(/flow/{T})과 같은 원천·같은 문(displayLevels), 공급사 호출 없음
import { opexLink } from '@/lib/seo/macroDates2027';
import { MAX_PAIN_TICKERS, maxPainGap } from '@/lib/seo/maxPainTickers';
import { peekStructureLevelsDetailed } from '@/services/structureService';
import { displayLevels } from '@/lib/optionLevelGate';
import { isOptionExpiredAt, etLastClosedSessionDate } from '@/lib/marketCalendar';
import { readSessionQuote } from '@/services/whyPageService';
import { peekEodCloseRow } from '@/services/intrinioClient';

type Loc = 'en' | 'ko' | 'ja';
const T = {
  en: { h: 'Max pain today: popular stocks and ETFs', t: 'Ticker', mp: 'Max pain', p: 'Price', g: 'Gap', e: 'Expiry', note: 'Gap = how far the price sits above (+) or below (−) max pain. Price is the latest regular-session price. Expiry is the options expiration used for max pain.' },
  ko: { h: '오늘의 맥스페인: 많이 찾는 종목', t: '종목', mp: '맥스페인', p: '주가', g: '차이', e: '만기', note: '차이 = 주가가 맥스페인보다 얼마나 위(+)·아래(−)인지. 주가는 가장 최근 정규장 가격이고, 만기는 맥스페인을 계산한 옵션 만기일입니다.' },
  ja: { h: '本日のマックスペイン：よく検索される銘柄', t: '銘柄', mp: 'マックスペイン', p: '株価', g: '差', e: '満期', note: '差 = 株価がマックスペインよりどれだけ上（+）・下（−）か。株価は直近の通常取引の価格、満期はマックスペインの計算に使ったオプションの満期日です。' },
} as const;
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;

export async function MaxPainTable({ locale, cta }: { locale: Loc; cta: { href: string; text: string } }) {
  const now = Date.now(), last = etLastClosedSessionDate(now);
  const sv = await peekStructureLevelsDetailed(MAX_PAIN_TICKERS, [], undefined, { refresh: false }).catch(() => null);
  const rows = (await Promise.all(MAX_PAIN_TICKERS.map(async (ticker) => {
    const sl = sv?.levels.get(ticker);
    if (!sl?.levelsExpiration || isOptionExpiredAt(sl.levelsExpiration, now)) return null;
    const lv = displayLevels(sl, null, 'web/maxpain-table', now);
    if (lv.maxPain == null || lv.levelsStaleReason) return null;
    const quote = await readSessionQuote(ticker, now).catch(() => null);
    const eod = quote ? null : await peekEodCloseRow(ticker).catch(() => null);
    const price = quote?.price ?? (eod && !eod.provisional && eod.date === last ? eod.close : null);
    return { ticker, maxPain: lv.maxPain, price, gap: maxPainGap(price, lv.maxPain), exp: sl.levelsExpiration };
  }))).filter((r): r is NonNullable<typeof r> => !!r);
  if (rows.length < 8) return null;
  const t = T[locale];
  const cell = { padding: '9px 4px', borderBottom: '1px solid #eef1f6', textAlign: 'right' as const, whiteSpace: 'nowrap' as const };
  const head = { ...cell, color: '#7b8496', fontSize: 12.5, fontWeight: 600 };
  return (
    <section>
      <h2 style={{ fontSize: 18, margin: '26px 0 8px', fontWeight: 800 }}>{t.h}</h2>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
        <thead><tr>
          <th style={{ ...head, textAlign: 'left' }}>{t.t}</th><th style={head}>{t.mp}</th><th style={head}>{t.p}</th><th style={head}>{t.g}</th><th style={head}>{t.e}</th>
        </tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.ticker}>
            <td style={{ ...cell, textAlign: 'left' }}><a href={`/${locale}/flow/${r.ticker}`} style={{ fontWeight: 800, color: '#0f172a' }}>{r.ticker}</a></td>
            <td style={{ ...cell, fontWeight: 700 }}>{usd(r.maxPain)}</td>
            <td style={cell}>{r.price == null ? '—' : usd(r.price)}</td>
            <td style={cell}>{r.gap == null ? '—' : `${r.gap > 0 ? '+' : r.gap < 0 ? '−' : ''}${Math.abs(r.gap).toFixed(1)}%`}</td>
            <td style={{ ...cell, color: '#5b6472' }}>{Number(r.exp.slice(5, 7))}/{Number(r.exp.slice(8, 10))}</td>
          </tr>
        ))}</tbody>
      </table>
      <p style={{ color: '#8a93a3', fontSize: 13, lineHeight: 1.6, margin: '10px 0 0' }}>{t.note}{opexLink(locale, now) && <> <a href={`/${locale}/learn/options-expiration-dates-2027`} style={{ color: '#5b6472' }}>{opexLink(locale, now)}</a></>}</p>
      <a href={cta.href} rel="noopener" style={{ display: 'block', textAlign: 'center', background: '#17191E', color: '#fff', textDecoration: 'none', fontWeight: 800, borderRadius: 12, padding: '13px 16px', marginTop: 16 }}>{cta.text} →</a>
    </section>
  );
}
