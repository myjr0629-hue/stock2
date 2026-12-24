import type { Metadata } from 'next';
import Link from 'next/link';
import { datasetDescription } from '@/lib/seo/datasetDescription';
import { publicBase } from '@/lib/net/publicBase';
import { byId, specCopy } from '@/lib/rankings/registry';
import { loadRankingSnapshot, describeItem, emptyText } from '@/lib/rankings/present';
import { rankingBadgePhase } from '@/lib/rankings/badge';
import { markPageView } from '@/lib/marketing/pageViewMark';

// ============================================================================
// /[locale]/rankings — 랭킹 엔진의 «공개 표면».
//
// 왜 만드는가 (2026-09-01):
//   랭킹 11종을 만들어 놓고 API 에만 두면 검색엔진은 존재를 모른다. 이건
//   우리가 가진 것 중 «남이 못 만드는» 유일한 콘텐츠다 — 평소 대비 이탈,
//   은밀 축적, 실적 없는 IV 상승 같은 건 어디에도 없다.
//
//   그리고 이 페이지는 티커 3,585개 페이지로 내부 링크를 뿌린다. 매일 값이
//   바뀌므로 «신선한 허브»가 되고, 거기서 나가는 링크가 개별 티커 페이지의
//   발견·평가를 돕는다. (색인 531/960 이던 상황에서 이게 필요하다.)
//
// ⚠️ 자체 API 를 부를 때는 «공개 도메인»을 쓴다 — 요청 origin 을 쓰면
//    크론·프리렌더 시점에 보호된 내부 주소로 나가 실패한다.
// ============================================================================

// (layout 이 headers() 를 읽어 매 요청 동적 렌더다 — 자료의 신선도는 present.ts 의 공용 스냅샷이 정한다)
export const revalidate = 1800;

type Loc = 'en' | 'ko' | 'ja';

const COPY = {
    en: {
        h1: 'Today’s Market Rankings — What Broke From Normal',
        title: 'Unusual Options Activity & Dark Pool Rankings Today | SIGNUM HQ',
        desc: 'Daily rankings built from options flow and FINRA off-exchange data: what deviated from its own normal, max pain gaps, gamma flip proximity, stealth accumulation and insider open-market buys.',
        lead: 'Not the biggest — the furthest from their own normal. Every ranking below compares a stock against its own recent history, because absolute size just re-ranks the mega caps every day.',
        empty: 'No names cleared the gates.',
        waiting: 'Waiting on data', updated: 'Updated', method: 'How these are built',
        cta: 'See it live in the free app', ticker: 'Ticker',
        intraday: 'During the session', postclose: 'After the close', anytime: 'Any time',
    },
    ko: {
        h1: '오늘의 시장 랭킹 — 평소와 달라진 것',
        title: '오늘의 이상 옵션·다크풀 랭킹 | SIGNUM HQ',
        desc: '옵션 자금 흐름과 FINRA 장외 데이터로 매일 만드는 랭킹 — 평소 대비 이탈, 맥스페인 이격, 감마플립 근접, 은밀 축적, 내부자 장내 매수.',
        lead: '가장 큰 종목이 아니라 «자기 평소»에서 가장 멀어진 종목입니다. 절대 크기로 줄 세우면 매일 같은 대형주만 나옵니다.',
        empty: '최근엔 기준을 통과한 종목이 없습니다.',
        waiting: '자료 축적 중', updated: '갱신', method: '어떻게 만드나',
        cta: '무료 앱에서 실시간으로 보기', ticker: '종목',
        intraday: '장중', postclose: '마감 후', anytime: '상시',
    },
    ja: {
        h1: '本日のマーケットランキング — 平常から外れた銘柄',
        title: '本日の異常オプション・ダークプール ランキング | SIGNUM HQ',
        desc: 'オプション資金フローとFINRA取引所外データから毎日作るランキング — 平常からの乖離、マックスペイン乖離、ガンマフリップ接近、静かな買い集め、インサイダーの市場内買い。',
        lead: '大きい銘柄ではなく«その銘柄の平常»から最も外れた銘柄です。絶対値で並べると毎日同じ大型株になります。',
        empty: '直近は基準を通過した銘柄がありません。',
        waiting: 'データ蓄積中', updated: '更新', method: '作り方',
        cta: '無料アプリでリアルタイムに見る', ticker: '銘柄',
        intraday: '取引時間中', postclose: '引け後', anytime: '常時',
    },
} as const;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const l = (['en', 'ko', 'ja'].includes(locale) ? locale : 'en') as Loc;
    const c = COPY[l];
    const base = publicBase();
    const url = `${base}/${l}/rankings`;
    const images = [{ url: `${url}/maxpain-gap/opengraph-image`, width: 1200, height: 630 }];
    return {
        title: c.title, description: c.desc,
        alternates: {
            canonical: url,
            languages: {
                en: `${base}/en/rankings`, ko: `${base}/ko/rankings`, ja: `${base}/ja/rankings`,
                'x-default': `${base}/en/rankings`,
            },
        },
        openGraph: { title: c.title, description: c.desc, url, type: 'website', images },
        twitter: { card: 'summary_large_image', title: c.title, description: c.desc, images },
    };
}

type Item = Record<string, any>;
type Block = { available: boolean; phase?: string; name?: Record<string, string>; what?: string; why?: string; items?: Item[]; reason?: string; readiness?: any;
    /** 마감 후 랭킹의 마감 날짜(API v8) — 값 한 줄의 «오늘» 자리에 그 요일을 단다 */
    session?: string | null };

export default async function RankingsPage({ params }: { params: Promise<{ locale: string }> }) {
    const { locale } = await params;
    await markPageView('rankings', locale); // 사람 페이지뷰 — 응답 뒤 집계(lib/marketing/pageViewHuman)
    const l = (['en', 'ko', 'ja'].includes(locale) ? locale : 'en') as Loc;
    const c = COPY[l];
    // 허브·상세 36장이 함께 쓰는 한 스냅샷(present.ts) — 여기선 랭킹마다 상위 5개만 보인다
    const data = await loadRankingSnapshot();
    const blocks = Object.entries((data?.results || {}) as Record<string, Block>);
    const phaseLabel = (p?: string) => c[rankingBadgePhase(p, data?.session)];

    // 구조화 데이터 — Dataset. creator 에 @type 을 «인라인»으로 넣어야 유효하다.
    const ld = {
        '@context': 'https://schema.org', '@type': 'Dataset',
        name: c.h1, description: datasetDescription(c.desc, l),
        url: `${publicBase()}/${l}/rankings`,
        license: `${publicBase()}/${l}/terms`,
        creator: { '@type': 'Organization', name: 'SIGNUM HQ', url: publicBase() },
        isAccessibleForFree: true,
        ...(data?.generatedAt ? { dateModified: data.generatedAt } : {}),
    };

    return (
        <main style={{ maxWidth: 940, margin: '0 auto', padding: '28px 18px 64px' }}>
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
            <h1 style={{ fontSize: 30, lineHeight: 1.25, margin: '0 0 10px', fontWeight: 800 }}>{c.h1}</h1>
            <p style={{ color: '#5b6472', margin: '0 0 8px', lineHeight: 1.6 }}>{c.lead}</p>
            {data?.generatedAt && (
                <p style={{ color: '#8a93a3', fontSize: 13, margin: '0 0 26px' }}>
                    {c.updated}: {new Date(data.generatedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC
                </p>
            )}

            {blocks.map(([id, b]) => {
                // 설명은 등록부의 번역본 — API 의 what/why 는 한국어 원문이라 en·ja 에 그대로 찍으면 샌다
                const spec = byId(id);
                const sc = spec ? specCopy(spec, l) : null;
                const what = sc?.what ?? (l === 'ko' ? b.what : undefined);
                const why = sc?.why ?? (l === 'ko' ? b.why : undefined);
                return (
                <section key={id} style={{ margin: '0 0 30px', border: '1px solid #e3e8ef', borderRadius: 14, padding: '18px 18px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: 19, margin: 0, fontWeight: 750 }}>
                            {/* 상세로 링크 — 랭킹마다 노리는 검색어가 다르다 */}
                            <Link href={`/${l}/rankings/${id}`} style={{ textDecoration: 'none', color: '#0f172a' }}>
                                {b.name?.[l] || id}
                            </Link>
                        </h2>
                        <span style={{ fontSize: 12, color: '#7b8496', border: '1px solid #dfe4ec', borderRadius: 999, padding: '2px 9px' }}>
                            {phaseLabel(b.phase)}
                        </span>
                    </div>
                    {what && <p style={{ color: '#5b6472', fontSize: 14, lineHeight: 1.65, margin: '8px 0 0' }}>{what}</p>}
                    {why && <p style={{ color: '#78818f', fontSize: 13.5, lineHeight: 1.65, margin: '6px 0 12px' }}>{why}</p>}

                    {b.available && b.items?.length ? (
                        <ol style={{ margin: '10px 0 0', padding: 0, listStyle: 'none' }}>
                            {b.items.slice(0, 5).map((it, i) => (
                                <li key={`${id}-${it.ticker}-${i}`} style={{ display: 'flex', gap: 12, alignItems: 'baseline', padding: '9px 0', borderTop: '1px solid #eef1f6' }}>
                                    <span style={{ width: 20, color: '#9aa3b2', fontWeight: 700, fontSize: 14 }}>{i + 1}</span>
                                    {/* 티커 페이지로 내부 링크 — 이 허브가 3,585개 페이지의 발견을 돕는다 */}
                                    <Link href={`/${l}/flow/${it.ticker}`} style={{ fontWeight: 800, fontSize: 16, minWidth: 74, textDecoration: 'none', color: '#0f172a' }}>
                                        {it.ticker}
                                    </Link>
                                    <span style={{ color: '#4b5563', fontSize: 14 }}>{describeItem(it, l, b?.session)}</span>
                                </li>
                            ))}
                        </ol>
                    ) : (
                        <p style={{ color: '#9aa3b2', fontSize: 13.5, margin: '10px 0 0' }}>{emptyText(b, l, c.waiting, c.empty)}</p>
                    )}
                </section>
                );
            })}

            <p style={{ margin: '28px 0 0', fontSize: 15 }}>
                <a href="https://www.signumhq.com/app?from=seo_rankings" style={{ fontWeight: 700 }}>{c.cta} →</a>
            </p>
        </main>
    );
}
