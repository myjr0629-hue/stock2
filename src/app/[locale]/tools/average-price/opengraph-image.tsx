import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { toLoc } from '@/lib/earningsWeek';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock Average Price Calculator — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function AveragePriceOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = AVG_COPY[l];
  const data = await readFile(join(process.cwd(), 'src/assets/why', l === 'ja' ? 'NotoSansJP-700.woff' : 'NotoSansKR-700.woff'));
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '60px 68px',
      backgroundColor: '#FAF8F3', color: '#17191E', fontFamily: 'Noto', fontWeight: 700 }}>
      <div style={{ display: 'flex', fontSize: 30, color: '#C2410C' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: l === 'ko' ? 54 : 62, marginTop: 52 }}>{c.title}</div>
      <div style={{ display: 'flex', fontSize: 48, marginTop: 72, paddingTop: 38, borderTop: '2px solid #E7E3DA' }}>10 × $100 + 10 × $80</div>
      <div style={{ display: 'flex', alignItems: 'center', marginTop: 24, fontSize: 38, color: '#55606B' }}>
        {c.result}<span style={{ marginLeft: 32, fontSize: 80, color: '#9A3412' }}>$90.00</span>
      </div>
    </div>, { ...size, fonts: [{ name: 'Noto', data, weight: 700 }] });
}
