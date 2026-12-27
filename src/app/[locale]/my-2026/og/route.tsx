// 「내 종목 2026 성적표」 공유 그림 — ?t=NVDA,AAPL (&sq=1 이면 정사각형 저장용). 글자는 고정 문구와 티커만 그린다. (2026-12-27)
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { toLoc } from '@/lib/seo/earningsPage';
import { dayText, moveText } from '@/lib/seo/yearReturns';
import { MY_COPY, MY_POPULAR, myCard, parsePicks } from '@/lib/seo/my2026';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const load = () => Promise.all([
  readFile(join(process.cwd(), 'src/assets/why/NotoSansKR-700.woff')),
  readFile(join(process.cwd(), 'src/assets/why/NotoSansJP-700.woff')),
]);
let fonts: ReturnType<typeof load> | undefined;

export async function GET(req: Request, { params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), q = new URL(req.url).searchParams, c = MY_COPY[l], sq = q.get('sq') === '1';
  const card = myCard(parsePicks(q.get('t') ?? undefined));
  const [kr, jp] = await (fonts ??= load());
  const W = sq ? 1080 : 1200, H = sq ? 1080 : 630, up = '#5FE0B0', down = '#FF947C', color = (n: number) => (n >= 0 ? up : down);
  const cells = card
    ? card.picks.map((p) => (
        <div key={p.t} style={{ display: 'flex', justifyContent: 'space-between', width: sq ? 446 : 230, padding: sq ? '10px 0' : '7px 0', borderTop: '1px solid #2A3240', fontSize: sq ? 34 : 24 }}>
          <span>{p.t}</span><span style={{ color: color(p.pct) }}>{moveText(p.pct)}</span>
        </div>
      ))
    : MY_POPULAR[l].slice(0, 10).map((t) => <div key={t} style={{ display: 'flex', width: sq ? 446 : 230, padding: '7px 0', borderTop: '1px solid #2A3240', fontSize: 26, color: '#C4CDDA' }}>{t}</div>);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: sq ? '64px 76px' : '44px 60px', backgroundColor: '#0B0E14', color: '#F4F1E8', fontWeight: 700, fontFamily: l === 'ja' ? 'JP, KR' : 'KR, JP' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: sq ? 34 : 28 }}>
        <span>{c.h1}</span><span style={{ color: '#F59E4B' }}>SIGNUM HQ</span>
      </div>
      <div style={{ display: 'flex', flexDirection: sq ? 'column' : 'row', justifyContent: 'space-between', marginTop: sq ? 40 : 30, flex: 1 }}>
        <div style={{ display: 'flex', flexDirection: 'column', width: sq ? 928 : 560 }}>
          {card
            ? <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', fontSize: sq ? 40 : 34, color: '#F59E4B' }}>{c.tiers[card.tier]}</div>
                <div style={{ display: 'flex', fontSize: sq ? 150 : 124, lineHeight: 1.15, color: color(card.avg) }}>{moveText(card.avg)}</div>
                <div style={{ display: 'flex', fontSize: sq ? 38 : 31, marginTop: 10 }}>{c.beat(card.beat)}</div>
                <div style={{ display: 'flex', fontSize: sq ? 28 : 23, color: '#AEB8C6', marginTop: 12 }}>{`S&P 500 ETF ${moveText(card.spy)} · ${c.asOf(dayText(card.asOf, l), card.full)}`}</div>
              </div>
            : <div style={{ display: 'flex', fontSize: 46, lineHeight: 1.4 }}>{c.link}</div>}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignContent: 'flex-start', width: sq ? 928 : 480, marginTop: sq ? 36 : 8 }}>{cells}</div>
      </div>
      <div style={{ display: 'flex', fontSize: sq ? 28 : 23, color: '#AEB8C6' }}>{`signumhq.com/${l}/my-2026`}</div>
    </div>,
    { width: W, height: H, fonts: [{ name: 'KR', data: kr, weight: 700 }, { name: 'JP', data: jp, weight: 700 }], headers: { 'Cache-Control': 'public, max-age=0, s-maxage=3600' } },
  );
}
