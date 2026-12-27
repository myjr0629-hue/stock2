// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { koreaHoldings, krName, money } from '@/lib/seo/koreaHoldings';

export const runtime = 'nodejs';
export const alt = 'US stocks Korean investors hold most, 2026 results — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function KoreanInvestorsOg() {
  const h = koreaHoldings(), pct = (n: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}%`;
  const col = (from: number) => (
    <div style={{ display: 'flex', flexDirection: 'column', width: 540 }}>
      {h.held0.slice(from, from + 5).map((r) => (
        <div key={r.t} style={{ display: 'flex', alignItems: 'center', height: 80, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 44, fontSize: 22, color: '#66707B' }}>{r.no}</div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: 29, fontWeight: 700 }}>{r.t}</div>
            <div style={{ display: 'flex', fontSize: 19, color: '#66707B' }}>{`${krName(r.t, 'en').replace(` (${r.t})`, '')} · ${money(r.usd, 'en')}`}</div>
          </div>
          <div style={{ display: 'flex', fontSize: 35, fontWeight: 700 }}>{pct(r.pct!)}</div>
        </div>
      ))}
    </div>
  );
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '38px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 44, fontWeight: 700 }}>{'What Korean investors held, and how 2026 went'}</div>
      <div style={{ display: 'flex', fontSize: 24, color: '#55606B', marginTop: 8, marginBottom: 20 }}>{`Top 10, weighted by value: ${pct(h.weighted)}. S&P 500 ETF: ${pct(h.spy)}. Dividends not included.`}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{col(0)}{col(5)}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', position: 'absolute', left: 48, right: 48, bottom: 24, fontSize: 19, color: '#C2410C' }}>
        <div style={{ display: 'flex', color: '#66707B' }}>{'Holdings: Korea Securities Depository (SEIBro), end of 2025'}</div><div style={{ display: 'flex' }}>SIGNUM HQ · signumhq.com</div>
      </div>
    </div>, size);
}
