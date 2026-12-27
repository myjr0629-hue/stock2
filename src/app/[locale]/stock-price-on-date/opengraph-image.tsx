import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Historical US stock price lookup by date — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function PriceOnDateOg() {
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '64px 68px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 28, color: '#C2410C', fontWeight: 700 }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: 76, marginTop: 62, fontWeight: 700 }}>US stock prices by date</div>
      <div style={{ display: 'flex', fontSize: 38, marginTop: 14, color: '#55606B' }}>Find the closing price as traded that day.</div>
      <div style={{ display: 'flex', marginTop: 78, paddingTop: 30, borderTop: '2px solid #E7E3DA', fontSize: 32 }}>Open · High · Low · Close · Volume · High-low average</div>
      <div style={{ display: 'flex', marginTop: 28, fontSize: 26, color: '#55606B' }}>Past five years · Free · No sign-up</div>
    </div>, size);
}
