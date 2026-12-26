// /[locale]/sp500-stocks-2026 — 「2026년 S&P 500 상승률·하락률 순위」. 공개·색인 대상, 저장 자료만(공급사 호출 0). (2026-12-27)
import { YearRankPage, yearRankMetadata } from '@/components/seo/YearRankPage';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }> };
export const generateMetadata = async ({ params }: P) => yearRankMetadata('sp500', (await params).locale);
export default async function Sp500YearPage({ params }: P) {
  return YearRankPage({ kind: 'sp500', locale: (await params).locale });
}
