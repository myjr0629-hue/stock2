'use client';

import { FOOTER_SEASON } from '@/lib/seo/footerSeason';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useState, useEffect } from 'react';

export function Footer() {
    const t = useTranslations('footer');
    const pathname = usePathname();

    // V8: Use useEffect to avoid hydration mismatch (SSR vs CSR pathname can differ)
    const [needsOffset, setNeedsOffset] = useState(false);
    useEffect(() => {
        const isGuide = pathname.includes('/how-it-works');
        const isIntel = pathname.includes('/intel') && !pathname.includes('/intel-guardian');
        setNeedsOffset(isGuide || isIntel);
    }, [pathname]);

    const isKorean = pathname.startsWith('/ko');
    const locale = pathname.startsWith('/ja') ? 'ja' : pathname.startsWith('/ko') ? 'ko' : 'en';

    return (
        <footer className={`border-t border-white/[0.03] bg-[#080d18] pb-20 md:pb-0 ${needsOffset ? 'lg:pl-56' : ''}`}>
            <div className="px-4 sm:px-6 pt-8 pb-4 lg:px-8 max-w-[1400px] mx-auto" suppressHydrationWarning>

                {/* ── 탐색 링크 ──
                    /tickers 는 595개 /flow/{티커} 페이지의 허브다. 사이트 전역 푸터에
                    걸어야 홈에서 한 홉으로 닿고 내부 링크 가중치가 흐른다.
                    (2026-08-22 실측: 홈 → 티커 링크가 «0개»였다)
                    12/22: «왜 움직였나»·실적 허브도 같은 이유로 — 홈에서 가는 링크가 없었다 */}
                <div className="text-[12px] text-slate-400 text-center mb-3 flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-1.5 sm:gap-x-4">
                    <Link href={`/${locale}/why`} className="underline hover:text-white transition-colors">
                        {isKorean ? '오늘 미국 주식, 왜 움직였나' : locale === 'ja' ? '今日の米国株、動いた理由' : 'Why U.S. stocks moved today'}
                    </Link>
                    <Link href={`/${locale}/earnings`} className="underline hover:text-white transition-colors">
                        {isKorean ? '미국 주식 실적 발표 일정' : locale === 'ja' ? '米国株の決算カレンダー' : 'U.S. earnings calendar'}
                    </Link>
                    <Link href={`/${locale}/market-hours`} className="underline hover:text-white transition-colors">
                        {isKorean ? '미국 증시 휴장일과 장 시간' : locale === 'ja' ? '米国株の休場日と取引時間' : 'U.S. market hours and holidays'}
                    </Link>
                    {FOOTER_SEASON.map((x) => (
                        <Link key={x.path} href={`/${locale}${x.path}`} className="underline hover:text-white transition-colors">{x[locale]}</Link>
                    ))}
                    <Link href={`/${locale}/tickers`} className="underline hover:text-white transition-colors">
                        {isKorean ? '전체 종목 — 주가와 고급 지표(다크풀·맥스페인)'
                          : locale === 'ja' ? '全ティッカー — 株価と上級データ（ダークプール・マックスペイン）'
                          : 'All tickers — prices and advanced data (dark pool, max pain)'}
                    </Link>
                </div>

                {/* ── Legal Links Row ── */}
                <div className="text-[12px] text-slate-400 text-center mb-3 flex flex-col sm:flex-row items-center justify-center gap-1.5 sm:gap-2 flex-wrap">
                    <span className="text-slate-500">© 2026 SIGNUM HQ, LLC. All rights reserved.</span>
                    <span className="text-slate-600 mx-1 hidden sm:inline">|</span>
                    <div className="flex items-center gap-2 flex-wrap justify-center">
                        <Link href={`/${locale}/terms`} className="underline hover:text-white transition-colors">
                            {isKorean ? '이용약관' : locale === 'ja' ? '利用規約' : 'Terms of Service'}
                        </Link>
                        <span className="text-slate-600">|</span>
                        <Link href={`/${locale}/privacy`} className="underline hover:text-white transition-colors">
                            {isKorean ? '개인정보처리방침' : locale === 'ja' ? 'プライバシーポリシー' : 'Privacy Policy'}
                        </Link>
                        <span className="text-slate-600">|</span>
                        <Link href={`/${locale}/refund`} className="underline hover:text-white transition-colors">
                            {isKorean ? '환불정책' : locale === 'ja' ? '返金ポリシー' : 'Refund Policy'}
                        </Link>
                    </div>
                    <span className="text-slate-600 mx-1 hidden sm:inline">|</span>
                    <span>{isKorean ? '연락처' : locale === 'ja' ? 'お問い合わせ' : 'Contact'}: <a href="mailto:contact@signumhq.com" className="underline hover:text-white transition-colors">contact@signumhq.com</a></span>
                </div>

                {/* ── Disclaimer ── */}
                <p className="text-[12px] leading-relaxed text-slate-400/70 text-center">
                    {t('disclaimer')}
                </p>
            </div>
        </footer>
    );
}
