// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { dogName, dowDogs, yieldText } from '@/lib/seo/dowDogs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Dogs of the Dow 2027 — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function DowDogsOg() {
  const h = dowDogs(), pct = (n: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}%`;
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${h.asOf}T00:00:00Z`));
  const col = (from: number) => (
    <div style={{ display: 'flex', flexDirection: 'column', width: 540 }}>
      {h.top.slice(from, from + 5).map((r, i) => (
        <div key={r.t} style={{ display: 'flex', alignItems: 'center', height: 80, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 44, fontSize: 22, color: '#66707B' }}>{from + i + 1}</div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: 29, fontWeight: 700 }}>{r.t}</div>
            <div style={{ display: 'flex', fontSize: 19, color: '#66707B' }}>{dogName(r.t, 'en').replace(` (${r.t})`, '')}</div>
          </div>
          <div style={{ display: 'flex', fontSize: 35, fontWeight: 700 }}>{yieldText(r.yield)}</div>
        </div>
      ))}
    </div>
  );
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '38px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 48, fontWeight: 700 }}>{h.full ? 'Dogs of the Dow 2027' : 'Dogs of the Dow 2027: the candidates'}</div>
      <div style={{ display: 'flex', fontSize: 23, color: '#55606B', marginTop: 6, marginBottom: 20 }}>{`Dividend yields at the ${day} close. The 2026 Dogs averaged ${pct(h.avg)}; the Dow ETF, ${pct(h.dow)}.`}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{col(0)}{col(5)}</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', position: 'absolute', left: 48, right: 48, bottom: 24, fontSize: 19, color: '#C2410C' }}>SIGNUM HQ · signumhq.com</div>
    </div>, size);
}
