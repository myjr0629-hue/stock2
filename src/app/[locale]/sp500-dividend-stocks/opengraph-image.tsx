import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { DIVIDEND_COPY, dividendYields } from '@/lib/seo/dividendYields';
import { yieldText } from '@/lib/seo/dowDogs';
import { toLoc } from '@/lib/seo/earningsPage';
import { longDate } from '@/lib/seo/stockSplits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'S&P 500 dividend yields · Top 5 · 2027 | SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function DividendImage({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = DIVIDEND_COPY[l], h = dividendYields();
  const data = await readFile(join(process.cwd(), 'src/assets/why', l === 'ja' ? 'NotoSansJP-700.woff' : 'NotoSansKR-700.woff'));
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '40px 64px', backgroundColor: '#FAF8F3', color: '#17191E', fontFamily: 'Noto', fontWeight: 700 }}>
      <div style={{ display: 'flex', fontSize: 26, color: '#C2410C' }}>SIGNUM HQ · 2027</div>
      <div style={{ display: 'flex', fontSize: 56, marginTop: 12 }}>{c.h1}</div>
      <div style={{ display: 'flex', fontSize: 28, color: '#55606B', marginBottom: 22 }}>{c.close(longDate(h.asOf, l))}</div>
      {h.rows.slice(0, 5).map((r, i) => (
        <div key={r.t} style={{ display: 'flex', height: 72, alignItems: 'center', borderTop: '2px solid #E7E3DA', fontSize: 42 }}>
          <span style={{ width: 74, color: '#66707B', fontSize: 28 }}>{i + 1}</span>
          <span style={{ flex: 1 }}>{r.t}</span><span>{yieldText(r.yield)}</span>
        </div>
      ))}
    </div>, { ...size, fonts: [{ name: 'Noto', data, weight: 700 }] });
}
