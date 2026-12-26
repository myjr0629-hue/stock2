// /[locale]/best-stocks-2026 — 「2026년 가장 많이 오른 미국 주식」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import { YearRankPage, yearRankMetadata } from '@/components/seo/YearRankPage';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
export const generateMetadata = async ({ params }: P) => yearRankMetadata('all', (await params).locale);
export default async function BestStocksPage({ params }: P) {
  return YearRankPage({ kind: 'all', locale: (await params).locale });
}
