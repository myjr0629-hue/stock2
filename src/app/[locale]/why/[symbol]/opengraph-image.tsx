import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { percent } from '@/lib/seo/whyPage';
import { isWhyTicker, readWhyPage } from '@/services/whyPageService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// 내장 글꼴로 세 언어 공통의 티커·거래일·등락률만 그린다.
export default async function WhyOg({ params }: { params: Promise<{ symbol: string }> }) {
  const ticker = (await params).symbol.toUpperCase();
  if (!isWhyTicker(ticker)) notFound();
  const { current: m } = await readWhyPage(ticker);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: 72,
      justifyContent: 'space-between', backgroundColor: '#0B0E14', color: '#F4F1E8' }}>
      <div style={{ display: 'flex', fontSize: 32, color: '#F59E4B' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: 106 }}>{ticker}</div>
      {m && <div style={{ display: 'flex', fontSize: 74, color: '#F59E4B' }}>{percent(m.change)}</div>}
      <div style={{ display: 'flex', fontSize: 32, color: '#D2D8E4' }}>
        {m ? m.date + ' ET · ' + { pre: 'Premarket', reg: 'Regular session', closed: 'Close' }[m.session] : 'signumhq.com'}
      </div>
    </div>, { ...size, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
}
