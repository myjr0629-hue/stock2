// 히트맵 공유 그림 — 링크를 붙이면 그날의 70칸이 그림으로 보인다. 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { publicBase } from '@/lib/net/publicBase';
import { buildHeatmap, heatColor, loadHeatmap, pctText, type HmBand } from '@/lib/seo/heatmapPage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'US stock market heat map — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const band = (b: HmBand) => (
  <div key={b.id} style={{ display: 'flex', flexDirection: 'column', marginBottom: 11 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 17, color: '#D2D8E4', marginBottom: 4 }}>
      <div style={{ display: 'flex' }}>{b.en}</div><div style={{ display: 'flex' }}>{pctText(b.avg)}</div>
    </div>
    <div style={{ display: 'flex', gap: 3 }}>
      {b.cells.map((c) => (
        <div key={c.t} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: 76, height: 62, borderRadius: 5, backgroundColor: heatColor(c.p), color: '#fff' }}>
          <div style={{ display: 'flex', fontSize: 20, fontWeight: 700 }}>{c.t}</div>
          <div style={{ display: 'flex', fontSize: 16 }}>{pctText(c.p)}</div>
        </div>
      ))}
    </div>
  </div>
);

export default async function HeatmapOg() {
  const v = buildHeatmap(await loadHeatmap(publicBase()));
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${v.date}T00:00:00Z`));
  const half = Math.ceil(v.bands.length / 2);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '32px 40px', backgroundColor: '#0B0E14', color: '#F4F1E8' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 18 }}>
        <div style={{ display: 'flex', fontSize: 40, fontWeight: 700 }}>US Stock Heat Map</div>
        <div style={{ display: 'flex', fontSize: 22, color: '#D2D8E4' }}>{v.measured ? `${day}${v.live ? ' · in session' : ' · close'} · ${v.up} up, ${v.down} down` : 'signumhq.com'}</div>
      </div>
      {v.measured > 0
        ? <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', width: 550 }}>{v.bands.slice(0, half).map(band)}</div>
            <div style={{ display: 'flex', flexDirection: 'column', width: 550 }}>{v.bands.slice(half).map(band)}</div>
          </div>
        : <div style={{ display: 'flex', fontSize: 44, color: '#D2D8E4', marginTop: 120 }}>70 stocks in 10 groups</div>}
      <div style={{ display: 'flex', position: 'absolute', right: 40, bottom: 16, fontSize: 17, color: '#F59E4B' }}>SIGNUM HQ · signumhq.com</div>
    </div>, { ...size, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
}
