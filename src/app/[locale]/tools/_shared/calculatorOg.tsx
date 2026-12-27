import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { Loc } from '@/lib/earningsWeek';

export async function calculatorOg(l: Loc, title: string, formula: string, label: string, result: string, titleSize: number) {
  const data = await readFile(join(process.cwd(), 'src/assets/why', l === 'ja' ? 'NotoSansJP-700.woff' : 'NotoSansKR-700.woff'));
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '60px 68px',
      backgroundColor: '#FAF8F3', color: '#17191E', fontFamily: 'Noto', fontWeight: 700 }}>
      <div style={{ display: 'flex', fontSize: 30, color: '#C2410C' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: titleSize, marginTop: 52 }}>{title}</div>
      <div style={{ display: 'flex', fontSize: 48, marginTop: 72, paddingTop: 38, borderTop: '2px solid #E7E3DA' }}>{formula}</div>
      <div style={{ display: 'flex', alignItems: 'center', marginTop: 24, fontSize: 38, color: '#55606B' }}>
        {label}<span style={{ marginLeft: 32, fontSize: 80, color: '#9A3412' }}>{result}</span>
      </div>
    </div>, { width: 1200, height: 630, fonts: [{ name: 'Noto', data, weight: 700 }] });
}
