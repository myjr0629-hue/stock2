// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { splitHubRows } from '@/lib/seo/splitHub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock split history by company — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function SplitHubOg() {
  const rows = splitHubRows('en').sort((a, b) => b.factor - a.factor).slice(0, 5);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '38px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 48, fontWeight: 700 }}>Stock split history by company</div>
      <div style={{ display: 'flex', fontSize: 24, color: '#55606B', marginTop: 6, marginBottom: 22 }}>What 1 original share has become</div>
      {rows.map((r) => (
        <div key={r.t} style={{ display: 'flex', alignItems: 'center', height: 78, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 420, fontSize: 32 }}>{r.name}</div>
          <div style={{ display: 'flex', flex: 1, fontSize: 24, color: '#66707B' }}>{`${r.n} splits`}</div>
          <div style={{ display: 'flex', fontSize: 35, fontWeight: 700 }}>{`${r.shares} shares`}</div>
        </div>))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', position: 'absolute', left: 48, right: 48, bottom: 24, fontSize: 19, color: '#C2410C' }}>SIGNUM HQ · signumhq.com</div>
    </div>, size);
}
