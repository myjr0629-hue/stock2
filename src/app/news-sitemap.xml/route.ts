import { publicBase } from '@/lib/net/publicBase';
import { newsSitemap } from '@/app/feeds/whyFeed';

export const dynamic = 'force-dynamic'; // 저장된 이유를 바로 읽는다 — 10분 캐시는 Cache-Control(CDN)이 맡는다

/** 구글 뉴스용 사이트맵 — 최근 48시간 안에 확인된 «왜 움직였나» 화면만, 이유를 확인한 시각 그대로 */
export async function GET() {
  const xml = await newsSitemap(publicBase(), Date.now());
  // 비었으면 읽기 실패일 수도 있다(저장소 오류도 빈 목록으로 온다) — 그 답을 10분 붙잡아 두지 않는다
  const cache = xml.includes('<url>') ? 'public, max-age=0, s-maxage=600' : 'no-store';
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': cache } });
}
