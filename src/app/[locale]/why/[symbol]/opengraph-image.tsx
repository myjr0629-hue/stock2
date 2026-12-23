import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { toLoc } from '@/lib/earningsWeek';
import { companyNames } from '@/lib/seo/earningsPage';
import { earningsSymbol, percent, WHY_COPY } from '@/lib/seo/whyPage';
import { isWhyTicker, readWhyPage, whyShareUntil } from '@/services/whyPageService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

function loadFonts() {
  return Promise.all([
    readFile(join(process.cwd(), 'src/assets/why/NotoSansKR-700.woff')),
    readFile(join(process.cwd(), 'src/assets/why/NotoSansJP-700.woff')),
    readFile(join(process.cwd(), 'src/assets/why/coverage.bin')),
  ]);
}
let fonts: ReturnType<typeof loadFonts> | undefined;

export default async function WhyOg({ params }: { params: Promise<{ locale: string; symbol: string }> }) {
  const { locale, symbol } = await params;
  const l = toLoc(locale), ticker = symbol.toUpperCase();
  if (!isWhyTicker(ticker)) notFound();
  const { current: m, quote, now } = await readWhyPage(ticker);
  const change = quote?.change ?? m?.change;
  const until = m && whyShareUntil(ticker, m, now);
  const ttl = until ? Math.max(0, Math.min(300, Math.floor((until - now) / 1000))) : 300;
  const [kr, jp, coverage] = await (fonts ??= loadFonts());
  // next/og는 없는 글자를 외부에서 찾는다. 두 글꼴 cmap의 합집합(BMP, 하위 비트부터)만 전달한다.
  const local = (s: string) => Array.from(s, ch => {
    const n = ch.codePointAt(0)!;
    return coverage[n >> 3] & (1 << (n & 7)) ? ch : '?';
  }).join('');
  const name = local(companyNames(earningsSymbol(ticker))?.[l] ?? '');
  const reason = m ? local(m.text[l]) : '';
  const length = Array.from(reason).reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? 0.6 : 1), 0);
  const accent = change == null ? '#F59E4B' : change >= 0 ? '#5FE0B0' : '#FF947C';

  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '44px 64px',
      backgroundColor: '#0B0E14', color: '#F4F1E8', fontWeight: 700, fontFamily: l === 'ja' ? 'JP, KR' : 'KR, JP' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 29, color: '#F59E4B' }}>
        <span>SIGNUM HQ</span>
        <span style={{ color: '#C4CDDA' }}>{m ? m.date + ' ET · ' + WHY_COPY[l][m.session] : 'signumhq.com'}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 22, fontSize: 106 }}>
        <span>{ticker}</span>
        {change != null && <span style={{ color: accent, fontSize: 88 }}>{percent(change)}</span>}
      </div>
      {name && name !== ticker && <div style={{ display: 'flex', color: '#CCD4E0', fontSize: Math.min(42, 1700 / name.length) }}>{name}</div>}
      {reason && <div style={{ display: 'flex', marginTop: 30, paddingTop: 26, borderTop: '2px solid #394450',
        fontSize: length > 100 ? 35 : length > 72 ? 40 : 48, lineHeight: 1.32, wordBreak: 'break-word' }}>{reason}</div>}
    </div>, { ...size, fonts: [{ name: 'KR', data: kr, weight: 700 }, { name: 'JP', data: jp, weight: 700 }],
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=' + ttl } });
}
