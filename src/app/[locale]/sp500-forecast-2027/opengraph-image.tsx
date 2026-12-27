// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { num, pctOf, spTargets, tFacts } from '@/lib/seo/spTargets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'S&P 500 forecast 2027 — Wall Street targets — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function SpForecastOg() {
  const h = spTargets(), a = tFacts('en'), w = (v: number) => (v / h.hi.target) * 520, step = (h.rows.length - 1) / 5, rows = h.rows.length <= 6 ? h.rows : [0, 1, 2, 3, 4, 5].map((i) => h.rows[Math.round(i * step)]!);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '36px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 50, fontWeight: 700 }}>S&P 500 forecast 2027</div>
      <div style={{ display: 'flex', fontSize: 25, color: '#55606B', marginTop: 4, marginBottom: 20 }}>{`Median of ${a.n} Wall Street targets: ${a.med} (${a.medP})`}</div>
      {rows.map((r) => (
        <div key={r.firm} style={{ display: 'flex', alignItems: 'center', height: 66, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 330, fontSize: 25 }}>{r.firm}</div>
          <div style={{ display: 'flex', width: w(r.target), height: 20, backgroundColor: '#C2410C' }} />
          <div style={{ display: 'flex', marginLeft: 16, fontSize: 28 }}>{num(r.target)}</div>
          <div style={{ display: 'flex', marginLeft: 12, fontSize: 21, color: '#66707B' }}>{pctOf(r.target, h.spx.close)}</div>
        </div>))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', position: 'absolute', left: 48, right: 48, bottom: 22, fontSize: 19, color: '#C2410C' }}>SIGNUM HQ · signumhq.com</div>
    </div>, size);
}
