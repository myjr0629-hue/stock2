// 올해 S&P 500 순위 공유 그림 — 왼쪽 상위 5, 오른쪽 하위 5. 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { nameWithTicker } from '@/lib/seo/earningsPage';
import { SP500, yearReturns } from '@/lib/seo/yearReturns';

export const runtime = 'nodejs';
export const alt = 'Best and worst S&P 500 stocks of 2026 — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Sp500YearOg() {
  const y = yearReturns(undefined, SP500), n = y.ranks.length;
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${y.asOf}T00:00:00Z`));
  const name = (t: string) => { const n = nameWithTicker(t, 'en').replace(` (${t})`, ''); return n === t ? '' : n; };
  const pct = (n: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}%`;
  const col = (rows: { r: typeof y.ranks[number]; no: number }[]) => (
    <div style={{ display: 'flex', flexDirection: 'column', width: 540 }}>
      {rows.map(({ r, no }) => (
        <div key={r.t} style={{ display: 'flex', alignItems: 'center', height: 82, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 52, fontSize: 22, color: '#66707B' }}>{no}</div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: 30, fontWeight: 700 }}>{r.t}</div>
            <div style={{ display: 'flex', fontSize: 19, color: '#66707B' }}>{name(r.t)}</div>
          </div>
          <div style={{ display: 'flex', fontSize: 36, fontWeight: 700 }}>{pct(r.pct)}</div>
        </div>
      ))}
    </div>
  );
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '40px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 46, fontWeight: 700 }}>Best and worst S&P 500 stocks of 2026</div>
      <div style={{ display: 'flex', fontSize: 22, color: '#55606B', marginTop: 6, marginBottom: 20 }}>
        {`${y.full ? 'Full year' : `Through ${day}`}. S&P 500 ETF (SPY): ${pct(y.spy)}. Dividends not included.`}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{col(y.ranks.slice(0, 5).map((r, i) => ({ r, no: i + 1 })))}{col(y.ranks.slice(-5).reverse().map((r, i) => ({ r, no: n - i })))}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', position: 'absolute', left: 48, right: 48, bottom: 22, fontSize: 19, color: '#C2410C' }}>
        <div style={{ display: 'flex', color: '#66707B' }}>{`${n} members ranked`}</div><div style={{ display: 'flex' }}>SIGNUM HQ · signumhq.com</div>
      </div>
    </div>, size);
}
