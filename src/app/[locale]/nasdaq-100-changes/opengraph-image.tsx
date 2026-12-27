import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { toLoc } from '@/lib/seo/earningsPage';
import { added, NDX_COPY, removed, type NdxStock } from '@/lib/seo/ndxChanges';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Nasdaq-100 changes · December 21, 2026 | SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function NdxOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = NDX_COPY[l];
  const data = await readFile(join(process.cwd(), 'src/assets/why', l === 'ja' ? 'NotoSansJP-700.woff' : 'NotoSansKR-700.woff'));
  const list = (label: string, rows: NdxStock[], color: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', marginTop: 38, borderTop: '2px solid #E7E3DA', paddingTop: 18 }}>
      <div style={{ display: 'flex', fontSize: 30, color }}>{label}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 48, marginTop: 6 }}>
        {rows.map(s => <span key={s.t}>{s.t}</span>)}
      </div>
    </div>
  );
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '48px 64px', backgroundColor: '#FAF8F3', color: '#17191E', fontFamily: 'Noto', fontWeight: 700 }}>
      <div style={{ display: 'flex', fontSize: 28, color: '#C2410C' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: 60, marginTop: 20 }}>{c.h1}</div>
      <div style={{ display: 'flex', fontSize: 32, color: '#55606B' }}>{c.date}</div>
      {list(c.inTitle, added, '#2F7D5B')}
      {list(c.outTitle, removed, '#C2410C')}
    </div>, { ...size, fonts: [{ name: 'Noto', data, weight: 700 }] });
}
