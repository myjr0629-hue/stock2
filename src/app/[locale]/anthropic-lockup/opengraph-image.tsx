import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { ANT_COPY, EVENTS, lockupState, shares } from '@/lib/seo/antLockup';
import { toLoc } from '@/lib/seo/earningsPage';
import { longDate } from '@/lib/seo/stockSplits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Anthropic (ANT) lockup expiration dates | SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function AntLockupOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = ANT_COPY[l], { next } = lockupState();
  const data = await readFile(join(process.cwd(), 'src/assets/why', l === 'ja' ? 'NotoSansJP-700.woff' : 'NotoSansKR-700.woff'));
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '56px 64px', backgroundColor: '#FAF8F3', color: '#17191E', fontFamily: 'Noto', fontWeight: 700 }}>
      <div style={{ display: 'flex', fontSize: 28, color: '#C2410C' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: 50, marginTop: 20 }}>{c.h1}</div>
      <div style={{ display: 'flex', fontSize: 34, color: '#55606B', marginTop: 70 }}>{c.nextT}</div>
      <div style={{ display: 'flex', fontSize: next ? 92 : 58 }}>{next ? longDate(next.date, l) : c.none}</div>
      <div style={{ display: 'flex', fontSize: 46, marginTop: 14, color: '#C2410C' }}>{c.upTo(shares((next ?? EVENTS[0]).max, l))}</div>
    </div>, { ...size, fonts: [{ name: 'Noto', data, weight: 700 }] });
}
