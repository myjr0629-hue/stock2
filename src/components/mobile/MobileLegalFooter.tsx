'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { FOOTER_SEASON } from '@/lib/seo/footerSeason';

/**
 * MobileLegalFooter — Compact legal footer for all mobile pages.
 * Rendered via layout.tsx SSR bifurcation (above MobileBottomNav).
 * Displays: © copyright, Terms/Privacy/Refund links, disclaimer text.
 * All text is fully i18n via next-intl (en/ko/ja).
 */
export function MobileLegalFooter() {
    const pathname = usePathname();
    const t = useTranslations('footer');
    // 이 usePathname 은 언어 앞머리를 떼고 준다 — 주소가 아니라 언어 값으로 가른다
    const locale = useLocale();
    const isKorean = locale === 'ko';
    const isJapanese = locale === 'ja';

    if (pathname.includes('/app-view')) return null;

    return (
        <footer className="border-t border-white/[0.04] bg-[#050a14] px-4 pt-4 pb-6">
            {/* 탐색 링크 — 구글은 모바일 화면으로 색인한다. PC 하단(Footer)에만 있으면 홈에서 허브로 가는 길이 구글에 없다(12/22) */}
            <div className="flex flex-col items-center gap-y-2 text-[12px] text-slate-400 mb-4">
                <Link href="/why" className="underline hover:text-white transition-colors">
                    {isKorean ? '오늘 미국 주식, 왜 움직였나' : isJapanese ? '今日の米国株、動いた理由' : 'Why U.S. stocks moved today'}
                </Link>
                <Link href="/earnings" className="underline hover:text-white transition-colors">
                    {isKorean ? '미국 주식 실적 발표 일정' : isJapanese ? '米国株の決算カレンダー' : 'U.S. earnings calendar'}
                </Link>
                <Link href="/market-hours" className="underline hover:text-white transition-colors">
                    {isKorean ? '미국 증시 휴장일과 장 시간' : isJapanese ? '米国株の休場日と取引時間' : 'U.S. market hours and holidays'}
                </Link>
                {FOOTER_SEASON.map((x) => (
                    <Link key={x.path} href={x.path} className="underline hover:text-white transition-colors">{isKorean ? x.ko : isJapanese ? x.ja : x.en}</Link>
                ))}
                <Link href="/tickers" className="underline hover:text-white transition-colors">
                    {isKorean ? '전체 종목 주가와 고급 지표' : isJapanese ? '全ティッカーの株価と上級データ' : 'All tickers: prices and advanced data'}
                </Link>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-slate-400 mb-3">
                <span className="text-slate-500">© 2026 SIGNUM HQ, LLC</span>
                <span className="text-slate-700">·</span>
                <Link href="/terms" className="underline hover:text-white transition-colors">
                    {isKorean ? '이용약관' : isJapanese ? '利用規約' : 'Terms of Service'}
                </Link>
                <span className="text-slate-700">·</span>
                <Link href="/privacy" className="underline hover:text-white transition-colors">
                    {isKorean ? '개인정보처리방침' : isJapanese ? 'プライバシーポリシー' : 'Privacy Policy'}
                </Link>
                <span className="text-slate-700">·</span>
                <Link href="/refund" className="underline hover:text-white transition-colors">
                    {isKorean ? '환불정책' : isJapanese ? '返金ポリシー' : 'Refund Policy'}
                </Link>
                <span className="text-slate-700">·</span>
                <span>
                    {isKorean ? '연락처' : isJapanese ? 'お問い合わせ' : 'Contact'}:{' '}
                    <a href="mailto:contact@signumhq.com" className="underline hover:text-white transition-colors">
                        contact@signumhq.com
                    </a>
                </span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500/70 text-center">
                {t('disclaimer')}
            </p>
        </footer>
    );
}
