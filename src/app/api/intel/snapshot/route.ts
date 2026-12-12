// ============================================================================
// /api/intel/snapshot — Sector Snapshot API
// POST: Save post-market snapshot (cron/manual trigger)
// GET:  Retrieve latest or specific-date snapshot
// ============================================================================

import { gammaLabel, gammaFacts, gammaPromptRule, GAMMA_MODEL_VERSION } from '@/lib/gammaModel';
import { hasModelCredentials } from '@/lib/ai/bedrockPolicy';
import { NextResponse } from 'next/server';
import { reportDate } from '@/lib/app/reportLink';
import { getETOffset } from '@/services/timezoneUtils';
import { saveSnapshot, getLatestSnapshot, getSnapshotByDate } from '@/lib/supabase/snapshot';
import type { SnapshotData, TickerSnapshot, SectorSummary, NewsDigestItem, BriefingData } from '@/types/sector';

/**
 * 숫자면 숫자, 아니면 null.
 * `?? 0` 의 대체품 — 0 은 「측정된 0」이라는 주장이라 못 잰 값에 쓰면 안 된다.
 */
function nz(v: any): number | null {
    const n = typeof v === 'string' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
}
import { fetchStockNews } from '@/services/newsHubProvider';
import { callBedrock } from '@/services/bedrockClient';
import { multiLangJsonGate } from '@/lib/ai/ladderGates';
import { restoreCommonTermsDeep } from '@/lib/ai/commonTerms';
import { getFromCache, setInCache } from '@/services/redisClient';
import { YAHOO_CACHE_KEYS, type YahooQuote } from '@/services/yahooFinanceHub';
import { publicBase } from '@/lib/net/publicBase';
import { readOptionAlpha } from '@/services/optionAlphaService';
import { ensureXsScores, xsSnapshotOverride, gradeForScore } from '@/services/xsScores';
import { readLastKnownAlpha } from '@/services/lastKnownAlpha';
import { pickSnapshotClose, snapshotCloseWindowOpen, snapshotPostAuthorized, type RealtimeCloseFields } from '@/lib/snapshotClosePrice';

/**
 * ★ [2026-10-24 감사 H2] 최신 스냅샷의 알파 점수·등급은 «지금 게시된 값»으로 읽는다.
 *   원인: 스냅샷은 마감 크론(21:00Z)이 그 시각의 알파 — XS 는 «전날판» — 로 저장하고 다음 마감까지 잠근다.
 *   XS 는 22:10Z 에 새로 게시되고, 내 종목·종목·cmd·포트폴리오(readOptionAlpha)와 인텔 fast 는 곧바로 새 값을 쓴다
 *   → 섹터 인텔만 하루 내내 전날 점수였다(10/22 ARM 7.5 F ↔ 36.6 D · MSFT 48.2 C ↔ 24.8 F).
 *   같은 출구(readOptionAlpha = 분석 캐시 + XS)에서 점수·등급만 가져온다. 근거·문구·나머지 칸은 저장본 그대로.
 *   분석 캐시가 없는 종목은 저장 점수에 같은 XS 덮기만 한다(못 잰 null 은 채우지 않는다).
 *   date 지정 조회(과거 기록)는 바꾸지 않는다. 실패하면 저장본 그대로 — 화면을 비우지 않는다.
 */
async function overlayCurrentAlpha(data: any): Promise<any> {
    const rows: any[] | null = Array.isArray(data?.tickers) ? data.tickers : null;
    if (!rows || rows.length === 0) return data;
    try {
        await ensureXsScores();
        const tickers = rows.map((t) => String(t?.ticker ?? '').toUpperCase()).filter(Boolean);
        const alpha = await readOptionAlpha(tickers, new Map());
        // ★ [2026-10-24 알파 0점] 분석 캐시는 장중·시간외(04~20 ET)엔 15분 지난 행을 버린다 → 그 종목은 fast·fast-all 과 같은
        //   «마지막 표시 점수»(XS 게시본 → 분석 캐시 마지막 알파, services/lastKnownAlpha)로. 그래도 없으면 아래 저장 점수.
        const coldSyms = tickers.filter((s) => nz(alpha.get(s)?.score) === null);
        const last = coldSyms.length ? await readLastKnownAlpha(coldSyms).catch(() => new Map()) : new Map();
        const next = rows.map((t) => {
            const sym = String(t?.ticker ?? '').toUpperCase();
            const a = alpha.get(sym);
            const live = nz(a?.score);
            if (live !== null) return { ...t, alpha_score: live, grade: a?.grade || gradeForScore(live) };
            const lk = last.get(sym);
            if (lk) return { ...t, alpha_score: lk.score, grade: lk.grade };
            const stored = nz(t?.alpha_score);
            if (stored === null || !sym) return t;
            const x = xsSnapshotOverride(sym, { score: stored, grade: t.grade ?? undefined });
            return { ...t, alpha_score: nz(x.score) ?? stored, grade: x.grade ?? t.grade ?? null };
        });
        const measured = next.map((t) => nz(t.alpha_score)).filter((v): v is number => v !== null);
        const summary = data.sector_summary && measured.length > 0
            ? { ...data.sector_summary, avg_alpha: Math.round(measured.reduce((s, v) => s + v, 0) / measured.length * 10) / 10 }
            : data.sector_summary;
        return { ...data, tickers: next, ...(summary !== undefined && { sector_summary: summary }) };
    } catch (e) {
        console.warn('[Snapshot API] alpha overlay skipped:', e);
        return data;
    }
}

export const maxDuration = 60;



// Sector ticker lists
const SECTOR_TICKERS: Record<string, string[]> = {
    m7: ['AAPL', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA'],
    physical_ai: ['PLTR', 'SERV', 'PL', 'TER', 'SYM', 'RKLB', 'ISRG'],
    silicon_core: ['AMD', 'AVGO', 'TSM', 'ARM', 'MU', 'ASML', 'MRVL'],
    power_matrix: ['CEG', 'VST', 'GEV', 'PWR', 'CCJ', 'SMR', 'ETN'],
    bio_pulse: ['LLY', 'NVO', 'VRTX', 'REGN', 'VKTX', 'AMGN', 'GILD'],
    cyber_shield: ['CRWD', 'PANW', 'FTNT', 'ZS', 'S', 'OKTA', 'NET'],
    orbit_defense: ['LMT', 'RTX', 'AXON', 'SPCX', 'LDOS', 'ASTS', 'LUNR'],
    quantum_edge: ['SMCI', 'SNOW', 'IONQ', 'DELL', 'AI', 'PATH', 'TWLO'],
    fintech_pulse: ['XYZ', 'PYPL', 'COIN', 'SOFI', 'AFRM', 'HOOD', 'UPST'],
    cloud_fortress: ['CRM', 'NOW', 'DDOG', 'WDAY', 'MDB', 'TEAM', 'HUBS'],
};

/**
 * GET /api/intel/snapshot?sector=m7&date=2026-02-10
 * Retrieve latest or date-specific snapshot
 */
/**
 * 규칙(언더바 넣기/빼기)으로 못 맞추는 짝만 손으로 적는다.
 * 실측으로 확인된 3쌍 — 크론이 쓰는 이름이 값이다.
 */
/**
 * 저장된 스냅샷의 「가짜 기본값」을 읽는 시점에 걷어낸다.
 *
 * ══════════════════════════════════════════════════════════════════════
 * [왜 필요한가]
 *   스냅샷은 하루 한 번 만들어져 그대로 굳는다. 그래서 만들 때 코드가
 *   `?? 0` 으로 채운 값이 **그 날짜에 영원히 남는다.** 실측(silicon_core
 *   2026-08-28): TSM 만 gex 0 · pcr 1 · maxPain 0 · callWall 0 · putFloor 0,
 *   같은 섹터의 나머지 6종목은 전부 실측값. 생성 당시 TSM 의 옵션 구조
 *   계산이 변수 섀도잉으로 죽어 있었고, 그 «없음»이 0 으로 저장된 것이다.
 *
 *   생성 코드는 고쳤지만 **이미 저장된 것은 안 고쳐진다.** 다음 크론까지
 *   화면은 「TSM 감마 0 · PCR 1(균형)」 이라고 말한다 — 측정 결과처럼.
 *
 * [판정]
 *   옵션 레벨 3개(maxPain·callWall·putFloor)가 **동시에 정확히 0** 인 것은
 *   시장 상태가 아니다. 옵션이 있는 종목이면 셋 다 0 일 수 없다.
 *   그건 「옵션 데이터가 아예 없었다」는 뜻이고, 그때 함께 채워진
 *   gex 0 · pcr 1 · regime NEUTRAL 도 측정값이 아니다. 전부 null 로 돌린다.
 *   (진짜 0 을 지울 위험은 없다 — 셋이 동시에 0 이 되는 실제 경우가 없다)
 */
function sanitizeStoredSnapshot(data: any): { data: any; healed: number } {
    const tickers = data?.tickers;
    if (!Array.isArray(tickers)) return { data, healed: 0 };
    let healed = 0;
    const out = tickers.map((t: any) => {
        const noOptions = t?.max_pain === 0 && t?.call_wall === 0 && t?.put_floor === 0;
        if (!noOptions) {
            // Historical snapshots mixed fast + batch with no row-level provenance.
            // Preserve all other fields. Their GEX cannot be assigned a sign by date.
            const gex = data.meta?.modelVersion === GAMMA_MODEL_VERSION ? t.gex : null;
            return { ...t, gex, gamma_regime: gammaLabel(gex) };
        }
        healed++;
        return {
            ...t,
            gex: null, pcr: null, max_pain: null, call_wall: null, put_floor: null,
            // 감마 레짐도 그때 같이 지어낸 값이다
            gamma_regime: null,
            // 무엇이 왜 비었는지 남긴다 — 소비처가 「측정 실패」로 읽을 수 있게
            _optionsUnavailable: true,
        };
    });
    const summary = data.sector_summary && data.meta?.modelVersion !== GAMMA_MODEL_VERSION
        ? { ...data.sector_summary, total_gex: null, dominant_regime: 'UNKNOWN' } : data.sector_summary;
    if (summary && summary !== data.sector_summary && (summary.briefing || summary.next_day_briefing_kr)) {
        const regenerated = generateNextDayBriefing(out, {
            dominantRegime: 'UNKNOWN', avgPcr: Number(summary.avg_pcr) || 0, totalGex: 0,
            gainers: summary.gainers, losers: summary.losers, outlook: summary.outlook,
        });
        summary.briefing = regenerated.briefing;
        summary.next_day_briefing_kr = regenerated.legacy;
    }
    return { data: { ...data, tickers: out, sector_summary: summary }, healed };
}

/**
 * [감사 M7 · 2026-10-24] 마감 뒤(17시대 ET) 만든 스냅샷의 close_price·change_pct 는 벤더 일봉 게시 전이라
 *   «정규장 마지막 체결»이다(MSFT 521.62/−2.13% ↔ 공식 종가 521.08/−2.23%). 그 세션의 공식 종가가 EOD 에 적재되면
 *   읽는 시점에 그 값으로 맞추고, 같은 입력에서 나오는 상승·하락 수와 템플릿 브리핑만 다시 계산한다.
 *   공식 종가가 아직 없거나 스냅샷이 장중에 만들어졌으면 저장값 그대로다(빈칸 없음 · 벤더 콜 0 · 저장본은 안 바꾼다).
 */
async function reconcileOfficialCloses(data: any): Promise<any> {
    const tickers = data?.tickers;
    if (!Array.isArray(tickers) || !tickers.length) return data;
    try {
        const { officialCloseForSnapshot } = await import('@/services/stalePriceRepair');
        const lookup = await officialCloseForSnapshot(data?.meta?.snapshot_timestamp);
        if (!lookup) return data;
        let changed = false;
        const next: TickerSnapshot[] = await Promise.all(tickers.map(async (t: any) => {
            if (!t || typeof t.ticker !== 'string') return t;
            const o = await lookup(t.ticker);
            if (!o) return t;
            const close_price = Math.round(o.close * 100) / 100;
            const change_pct = Math.round(((o.close - o.prevClose) / o.prevClose) * 10000) / 100;
            if (close_price === t.close_price && change_pct === t.change_pct) return t;
            changed = true;
            // 종목 판정·분석 문장도 POST 와 같은 입력 모양으로 다시 만든다(가격·등락만 공식 값으로).
            const q = {
                ticker: t.ticker, price: close_price, changePct: change_pct, alphaScore: t.alpha_score, gex: t.gex, pcr: t.pcr,
                gammaRegime: gammaLabel(t.gex), maxPain: t.max_pain, callWall: t.call_wall, putFloor: t.put_floor, rsi: t.rsi, rvol: t.rvol,
            };
            const verdict = generateVerdict(q);
            return { ...t, close_price, change_pct, verdict, analysis_kr: generateAnalysisKR(q, verdict) };
        }));
        if (!changed) return data;
        const out: any = { ...data, tickers: next };
        const s = data.sector_summary;
        if (s && typeof s === 'object') {
            const gainers = next.filter(t => t?.change_pct != null && t.change_pct > 0).length;
            const losers = next.filter(t => t?.change_pct != null && t.change_pct < 0).length;
            const summary: any = { ...s, gainers, losers };
            if (s.briefing || s.next_day_briefing_kr) {
                const b = generateNextDayBriefing(next, {
                    dominantRegime: s.dominant_regime, avgPcr: Number(s.avg_pcr) || 0, totalGex: Number(s.total_gex) || 0,
                    gainers, losers, outlook: s.outlook,
                });
                summary.next_day_briefing_kr = b.legacy;
                summary.briefing = { ...(s.briefing || {}), ...b.briefing };
            }
            out.sector_summary = summary;
        }
        out.meta = { ...(data.meta || {}), close_basis: 'official' };
        return out;
    } catch {
        return data;
    }
}

const SECTOR_ID_ALIASES: Record<string, string> = {
    cloudfortress: 'cloud_fortress',
    fintechpulse: 'fintech_pulse',
    quantumedge: 'quantum_edge',
    cloud_fortress: 'cloudfortress',
    fintech_pulse: 'fintechpulse',
    quantum_edge: 'quantumedge',
};

/**
 * ★ [2026-09-10] 섹터 «판정문»을 진짜 AI 로 덮는다.
 *
 *   원래 이 한 줄은 generateNextDayBriefing() 의 **하드코딩 분기 4갈래**였다
 *   (전 종목 상승 / 전 종목 하락 / 상승 2종 이하 / 그 외). 섹터가 달라도
 *   문장 골격이 같고 숫자만 바뀐다. 게다가 마감 후 한 번만 만들어져
 *   다음 거래일 장중 내내 «어제»를 설명했다(실측 4.6시간 전 · 날짜는 어제).
 *
 *   /api/cron/sector-headlines 가 10섹터를 **1콜**로 만들어 Redis 에 둔다.
 *   여기서는 «오늘 것이고 충분히 신선할 때만» 덮는다. 없거나 낡으면
 *   기존 템플릿이 그대로 나가므로 화면이 비지 않는다.
 */
async function overlayAiHeadline(snapshotData: any, sector: string): Promise<any> {
    try {
        if (!snapshotData?.sector_summary?.briefing) return snapshotData;
        const pack = await getFromCache<any>('intel:ai_headlines:v1');
        if (!pack?.sectors) return snapshotData;

        const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
        if (pack.date !== todayET) return snapshotData;

        const ageMin = (Date.now() - new Date(pack.generatedAt).getTime()) / 60000;
        if (!Number.isFinite(ageMin) || ageMin > 120) return snapshotData;

        // 크론과 이 라우트의 섹터 표기가 다를 수 있다(언더바 문제) — 둘 다 시도한다.
        const hit = pack.sectors[sector] || pack.sectors[sector.replace(/_/g, '')];
        if (!hit?.headline) return snapshotData;

        return {
            ...snapshotData,
            sector_summary: {
                ...snapshotData.sector_summary,
                briefing: {
                    ...snapshotData.sector_summary.briefing,
                    // 언어별로 «있는 것만» 덮는다. 크론이 en/ja 를 검증에서 뺐다면
                    // 그 언어는 기존 템플릿이 남아야 한다(빈 값으로 덮으면 화면이 빈다).
                    headline: hit.headline,
                    ...(hit.headlineEN ? { headlineEN: hit.headlineEN } : {}),
                    ...(hit.headlineJP ? { headlineJP: hit.headlineJP } : {}),
                    // 읽는 쪽이 «이게 AI 가 쓴 것»임을 알 수 있어야 검사기가 판정할 수 있다.
                    headlineSource: 'claude',
                    headlineAgeMin: Math.round(ageMin),
                    headlineSession: pack.session,
                },
            },
        };
    } catch {
        return snapshotData;   // 덮기에 실패하면 원본 그대로 — 절대 화면을 비우지 않는다
    }
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const sector = searchParams.get('sector');
    const date = searchParams.get('date');

    if (date && !reportDate(date)) return NextResponse.json({ error: 'Invalid date' }, { status: 400 });
    if (!sector) {
        return NextResponse.json(
            { error: 'Missing sector parameter' },
            { status: 400 }
        );
    }

    // ★ 크론(쓰는 쪽)과 설정(읽는 쪽)의 섹터 id 가 어긋나 있었다.
    //   vercel.json 크론: cloud_fortress · fintech_pulse · quantum_edge
    //   src/configs/*  : cloudfortress  · fintechpulse  · quantumedge   ← 언더바 누락
    //   나머지 7개는 우연히 일치해서, **3개 섹터만** 인텔 화면이 통째로
    //   「스냅샷 없음」이었다(2026-08-30 프로덕션 실측). 데이터는 내내 있었다.
    //   id 자체를 바꾸면 라우팅·i18n·다른 API 경로까지 건드리게 되므로
    //   여기서 두 표기를 모두 시도한다. 앞으로 어느 쪽으로 불러도 찾는다.
    const aliases = Array.from(new Set([
        sector,
        sector.replace(/_/g, ''),                       // silicon_core → siliconcore
        sector.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase(),
        SECTOR_ID_ALIASES[sector] || '',
    ].filter(Boolean)));

    try {
        const cacheKey = `snapshot:g${GAMMA_MODEL_VERSION}:${sector}:${date || 'latest'}`;
        const cached = await getFromCache<any>(cacheKey).catch(() => null);
        if (cached && (!date || cached.snapshot_date === date)) {
            const s1 = sanitizeStoredSnapshot(cached.data_json);
            return NextResponse.json({
                success: true,
                snapshot: date ? await reconcileOfficialCloses(s1.data) : await overlayAiHeadline(await overlayCurrentAlpha(await reconcileOfficialCloses(s1.data)), sector),
                snapshot_date: cached.snapshot_date,
                created_at: cached.created_at,
                source: 'REDIS',
                ...(s1.healed && { _healed: s1.healed }),
            });
        }

        let snapshot = null;
        for (const id of aliases) {
            snapshot = date ? await getSnapshotByDate(id, date) : await getLatestSnapshot(id);
            if (snapshot && (!date || snapshot.snapshot_date === date)) break;
            snapshot = null;
        }

        if (!snapshot) {
            return NextResponse.json(
                { error: 'No snapshot found', sector, date },
                { status: 404 }
            );
        }

        // Cache in Redis for 10 minutes (600s)
        await setInCache(cacheKey, {
            data_json: snapshot.data_json,
            snapshot_date: snapshot.snapshot_date,
            created_at: snapshot.created_at
        }, 600).catch(() => null);

        const s2 = sanitizeStoredSnapshot(snapshot.data_json);
        return NextResponse.json({
            success: true,
            snapshot: date ? await reconcileOfficialCloses(s2.data) : await overlayAiHeadline(await overlayCurrentAlpha(await reconcileOfficialCloses(s2.data)), sector),
            snapshot_date: snapshot.snapshot_date,
            created_at: snapshot.created_at,
            source: 'DB',
            ...(s2.healed && { _healed: s2.healed }),
        });
    } catch (e: any) {
        console.error('[Snapshot API] GET error:', e);
        return NextResponse.json(
            { error: 'Failed to fetch snapshot' },
            { status: 500 }
        );
    }
}

/**
 * POST /api/intel/snapshot
 * Body: { sector: 'm7' }
 * Triggered after market close to capture and save snapshot
 */
export async function POST(request: Request) {
    // [T51c · 2026-11-07 관문 11070756] 저장(POST)은 크론만 — 운영에선 CRON_SECRET(Authorization: Bearer) 없으면 401.
    //   이 경로는 그날 스냅샷을 덮어쓰고, 마감 뒤엔 종목별 Intrinio 실시간 조회(서버 전용 키)를 한다 — 외부 반복 호출로 공급사 요청·오값 덮어쓰기가 나지 않게.
    //   호출부: /api/cron/snapshot(같은 헤더를 붙인다). 로컬 시험·스크립트(NODE_ENV≠production)는 그대로.
    if (!snapshotPostAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET, process.env.NODE_ENV)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    try {
        // Support both body JSON and query params
        let sector: string;
        try {
            const body = await request.json();
            sector = body.sector as string;
        } catch {
            // If no body, try query params
            const { searchParams } = new URL(request.url);
            sector = searchParams.get('sector') || '';
        }

        if (!sector || !SECTOR_TICKERS[sector]) {
            return NextResponse.json(
                { error: 'Invalid sector', valid: Object.keys(SECTOR_TICKERS) },
                { status: 400 }
            );
        }

        const baseUrl = publicBase(request.url.split('/api/')[0]);
        const tickers = SECTOR_TICKERS[sector];

        // ── Fetch current live data: fast (prices) + watchlist/batch (alpha/RSI/RVOL) ──
        const bypassHeaders: Record<string, string> = {};
        if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
            bypassHeaders['x-vercel-protection-bypass'] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
        }

        const [fastRes, batchRes] = await Promise.all([
            // 1. Price data from Polygon batch
            fetch(`${baseUrl}/api/intel/fast?sector=${sector}`, {
                cache: 'no-store',
                headers: bypassHeaders,
            }),
            // 2. Alpha scores, RSI, RVOL from watchlist/batch (real-time calculation)
            fetch(`${baseUrl}/api/watchlist/batch?tickers=${tickers.join(',')}`, {
                cache: 'no-store',
                headers: bypassHeaders,
            }).catch(() => null),
        ]);

        if (!fastRes.ok) {
            return NextResponse.json(
                { error: 'Failed to fetch live data for snapshot' },
                { status: 502 }
            );
        }

        const text = await fastRes.text();
        if (!text) {
            return NextResponse.json(
                { error: 'Empty response from live API' },
                { status: 502 }
            );
        }

        let liveData: any;
        try { liveData = JSON.parse(text); } catch {
            return NextResponse.json(
                { error: 'Invalid JSON from live API' },
                { status: 502 }
            );
        }

        if (!liveData?.data || liveData.data.length === 0) {
            return NextResponse.json(
                { error: 'No ticker data available' },
                { status: 502 }
            );
        }

        // Parse watchlist/batch data and build lookup map
        const batchMap: Record<string, any> = {};
        if (batchRes && batchRes.ok) {
            try {
                const batchJson = await batchRes.json();
                (batchJson?.results || batchJson?.data || []).forEach((r: any) => {
                    batchMap[r.ticker] = r;
                });
            } catch { /* batch data optional, fast data is sufficient for prices */ }
        }

        // ── Build snapshot data ──
        const now = new Date();
        const snapshotDate = now.toISOString().split('T')[0]; // YYYY-MM-DD

        // Next market close (approximate: next weekday at ET 21:00 UTC)
        const nextClose = new Date(now);
        nextClose.setDate(nextClose.getDate() + 1);
        // Skip weekends
        if (nextClose.getDay() === 0) nextClose.setDate(nextClose.getDate() + 1);
        if (nextClose.getDay() === 6) nextClose.setDate(nextClose.getDate() + 2);
        // ET 16:00 — 그 날짜의 EDT/EST 오프셋으로(2026-11-02: 예전 UTC 21:00 고정은 서머타임 기간에 17:00 ET 였다)
        {
            const ymd = nextClose.toISOString().slice(0, 10);
            nextClose.setTime(Date.parse(`${ymd}T16:00:00${getETOffset(ymd)}`));
        }

        // [T51c] 마감 + 40분 이후에만 전일 종가·날짜·가격 이상 여부를 확인해 실시간 종가를 쓴다.
        // 11/6 전환은 21:28~21:31Z에 관측됐으며 실패 시 기존 값을 유지한다.
        const rtCloseMap: Record<string, RealtimeCloseFields | null> = {};
        // 창(마감 + 40분 ~ 그날 ET 자정) 밖이면 공급사를 부르지 않는다 — pickSnapshotClose 도 같은 창으로 거부하므로 헛호출이다.
        if (snapshotCloseWindowOpen(now.getTime())) {
            try {
                const { getRealtimeCloseFields } = await import('@/services/intrinioClient');
                const allowed = new Set(tickers.map((t) => t.toUpperCase()));
                const syms: string[] = liveData.data.map((q: any) => String(q?.ticker || '').toUpperCase()).filter((t: string) => t && allowed.has(t));
                // 마감(deadline) 뒤엔 재시도도 벤더에 보내지 않는다(각 시도 5초 상한) — 늦은 응답을 기다리느라 저장이 막히지 않게 8초에 끊고, 남은 호출도 거기서 멈춘다.
                const deadline = Date.now() + 8000;
                const got = await Promise.all(syms.map((s) => Promise.race([
                    getRealtimeCloseFields(s, deadline).catch(() => null),
                    new Promise<null>((r) => setTimeout(() => r(null), 8000)),
                ])));
                syms.forEach((s, k) => { rtCloseMap[s] = got[k]; });
            } catch { /* 없으면 기존 값 */ }
        }
        const closeBasisCount = { rt_close_price: 0, current: 0, held_prev_close: 0 };
        liveData = {
            ...liveData,
            data: liveData.data.map((q0: any) => {
                const baseChange = Array.isArray(q0?.missingFields) && q0.missingFields.includes('changePct') ? null : nz(q0?.changePct);
                const picked = pickSnapshotClose({
                    rt: rtCloseMap[String(q0?.ticker || '').toUpperCase()] ?? null,
                    nowMs: now.getTime(),
                    price: nz(q0?.price),
                    changePct: baseChange,
                });
                closeBasisCount[picked.basis]++;
                if (picked.heldPrevClose) closeBasisCount.held_prev_close++;
                if (picked.basis !== 'rt_close_price') return q0;
                // 판정·분석 문장도 아래에서 이 가격·등락으로 만든다(저장 값과 같은 입력)
                const missingFields = Array.isArray(q0.missingFields) ? q0.missingFields.filter((f: string) => f !== 'changePct') : q0.missingFields;
                return { ...q0, price: picked.price, changePct: picked.changePct, missingFields };
            }),
        };

        const gammaByTicker = new Map<string, ReturnType<typeof gammaFacts>>();
        const tickerSnapshots: TickerSnapshot[] = liveData.data.map((q: any) => {
            // Merge watchlist/batch data (alpha, RSI, RVOL, options) over fast data
            const batch = batchMap[q.ticker];
            // ⚠️ 여기서 `?? 0` 을 쓰면 「못 잰 것」이 「0 이라는 측정 결과」가 되어
            //    소비처(Intel 화면 · AI 프롬프트 · 섹터 요약)로 퍼진다.
            //    마지막 폴백은 반드시 null 이다.
            // ★ 배치 응답에 `flow` 라는 키는 없다 — 옵션 지표는 `realtime` 아래에 있다.
            //   `batch?.flow?.*` 는 모든 종목에서 항상 undefined 였고(실측),
            //   그래서 이 병합은 **한 번도 동작한 적이 없다.** 조용히 q.* 로만
            //   떨어졌을 뿐이라 에러도 안 났다. 실제 키로 바로잡는다.
            const rt = batch?.realtime;
            const alphaScore = nz(batch?.alphaSnapshot?.score ?? batch?.alpha?.score)
                ?? (Array.isArray(q.missingFields) && q.missingFields.includes('alphaScore') ? null : nz(q.alphaScore));
            const grade = batch?.alphaSnapshot?.grade ?? batch?.alpha?.grade ?? q.grade ?? null;
            const rsi = nz(rt?.rsi ?? q.rsi);
            const rvol = nz(rt?.relVol ?? q.rvol);
            // 우선순위는 「값이 있는 쪽」이다 — 앞이 null 이면 뒤를 본다
            const gex = Number.isFinite(rt?.gex) ? rt.gex : Number.isFinite(q.gex) ? q.gex : null;
            const observation = Number.isFinite(rt?.gex) ? rt : q;
            gammaByTicker.set(q.ticker, gammaFacts(gex, observation.gammaFlipLevel, observation.flipDirection));
            const pcr = nz(rt?.pcr) ?? nz(q.pcr);
            const maxPain = nz(rt?.maxPain) ?? nz(q.maxPain);
            const callWall = nz(rt?.callWall) ?? nz(q.callWall);
            const putFloor = nz(rt?.putFloor) ?? nz(q.putFloor);

            const merged = { ...q, alphaScore, grade, rsi, rvol, gex, pcr, maxPain, callWall, putFloor };

            // Generate AI verdict based on merged indicators
            const verdict = generateVerdict(merged);
            const analysis = generateAnalysisKR(merged, verdict);

            return {
                ticker: q.ticker,
                close_price: nz(q.price),
                // 결측을 채운 0은 저장 후에도 실측 0으로 복원되면 안 된다.
                change_pct: Array.isArray(q.missingFields) && q.missingFields.includes('changePct') ? null : nz(q.changePct),
                alpha_score: alphaScore,
                grade,
                volume: nz(q.volume),
                gex,
                pcr,
                // GEX 를 못 잰 종목에 'NEUTRAL' 을 쓰면 「중립이라고 판정했다」가 된다
                gamma_regime: gammaLabel(gex),
                max_pain: maxPain,
                call_wall: callWall,
                put_floor: putFloor,
                rsi,
                rvol,
                sparkline: q.sparkline || [],
                verdict,
                analysis_kr: analysis,
            };
        });

        // ── Build sector summary ──
        // ⚠️ 평균에 「못 잰 값」을 0 으로 넣으면 평균 자체가 내려앉는다.
        //    (다크풀이 죽었을 때 섹터 IFS 가 통째로 −12점 밀린 적이 있다)
        //    측정된 것만 세고, 분모도 그만큼만 쓴다.
        const avgOf = (vals: (number | null)[]): number | null => {
            const m = vals.filter((v): v is number => v != null && Number.isFinite(v));
            return m.length ? m.reduce((a, b) => a + b, 0) / m.length : null;
        };
        const gainers = tickerSnapshots.filter(t => t.change_pct != null && t.change_pct > 0).length;
        const losers = tickerSnapshots.filter(t => t.change_pct != null && t.change_pct < 0).length;
        const avgAlpha = avgOf(tickerSnapshots.map(t => t.alpha_score)) ?? 0;
        const avgPcr = avgOf(tickerSnapshots.map(t => t.pcr)) ?? 0;
        const totalGex = tickerSnapshots.reduce((sum, t) => sum + (t.gex ?? 0), 0);

        const regimeCounts = { LONG: 0, SHORT: 0, NEUTRAL: 0 };
        tickerSnapshots.forEach(t => {
            if (t.gamma_regime && t.gamma_regime in regimeCounts) {
                regimeCounts[t.gamma_regime as keyof typeof regimeCounts]++;
            }
        });
        const dominantRegime = gammaLabel(regimeCounts.LONG - regimeCounts.SHORT);

        const outlook = avgPcr < 0.8 ? 'BULLISH' : avgPcr > 1.2 ? 'BEARISH' : 'NEUTRAL';

        // ── [MACRO CONTEXT] Read from Redis only (Guardian already caches Yahoo data) ──
        let macroContext: SectorSummary['macroContext'] = undefined;
        try {
            const [redisVix, redisSpx, redisNq, redisTnx] = await Promise.all([
                getFromCache<YahooQuote>(YAHOO_CACHE_KEYS.VIX),
                getFromCache<YahooQuote>(YAHOO_CACHE_KEYS.SPX),
                getFromCache<YahooQuote>(YAHOO_CACHE_KEYS.NQ),
                getFromCache<YahooQuote>(YAHOO_CACHE_KEYS.TNX),
            ]);
            if (redisVix && redisSpx && redisNq && redisTnx) {
                macroContext = {
                    vix: { price: Math.round(redisVix.price * 100) / 100, changePct: Math.round(redisVix.changePct * 100) / 100 },
                    spx: { price: Math.round(redisSpx.price * 100) / 100, changePct: Math.round(redisSpx.changePct * 100) / 100 },
                    nq: { price: Math.round(redisNq.price * 100) / 100, changePct: Math.round(redisNq.changePct * 100) / 100 },
                    tnx: { price: Math.round(redisTnx.price * 100) / 100, changePct: Math.round(redisTnx.changePct * 100) / 100 },
                };
                console.log(`[Snapshot] Macro from Redis: VIX=${macroContext.vix.price}, SPX=${macroContext.spx.price}`);
            } else {
                console.log('[Snapshot] Macro data not in Redis yet, skipping macroContext');
            }
        } catch (macroErr) {
            console.warn('[Snapshot] Macro Redis read failed:', macroErr);
        }

        const briefingResult = generateNextDayBriefing(tickerSnapshots, {
            dominantRegime, avgPcr, totalGex, gainers, losers, outlook
        });

        // ── [NEWS DIGEST] Fetch M7 news + Gemini AI Insight ──
        let newsDigest: NewsDigestItem[] = [];
        let newsSentimentOverall: string = 'NEUTRAL';
        let newsDebugInfo: string = '';
        try {
            // Polygon API needs individual ticker calls (comma-separated not supported)
            const newsPromises = tickers.map(t => fetchStockNews([t], 3, true));
            const newsArrays = await Promise.all(newsPromises);
            const rawNews = newsArrays.flat();
            console.log(`[Snapshot] fetchStockNews returned ${rawNews.length} items from ${tickers.length} tickers`);
            if (rawNews.length > 0) console.log(`[Snapshot] First news: ${rawNews[0].headline}`);
            // Dedup by headline
            const seen = new Set<string>();
            const uniqueNews = rawNews.filter(n => {
                if (seen.has(n.headline)) return false;
                seen.add(n.headline);
                return true;
            }).slice(0, 8);

            if (uniqueNews.length > 0) {
                // Generate AI insights via Bedrock Claude Sonnet 4
                if (hasModelCredentials()) {
                    try {
                        const newsForPrompt = uniqueNews.map((n, i) => ({
                            id: i,
                            title: n.headline,
                            desc: n.summaryKR || n.headline,
                            tickers: n.relatedTickers?.filter(t => tickers.includes(t)) || [],
                            sentiment: n.sentiment,
                        }));

                        // 못 잰 값은 N/A 로 — AI 가 0 을 사실로 읽으면 안 된다
                        const tickerContext = tickerSnapshots.map(t =>
                            `${t.ticker}: ${t.change_pct == null ? 'N/A' : `${t.change_pct >= 0 ? '+' : ''}${t.change_pct.toFixed(2)}%`}, RSI ${t.rsi ?? 'N/A'}, PCR ${t.pcr ?? 'N/A'}, γ ${JSON.stringify(gammaByTicker.get(t.ticker))}`
                        ).join('; ');

                        const userPrompt = `Context: M7 sector today — ${tickerContext}
${gammaPromptRule}
Outlook: ${outlook}, Dominant Gamma: ${dominantRegime}

Analyze these ${newsForPrompt.length} news items and provide investment insights:
${JSON.stringify(newsForPrompt)}

For each news item, provide:
1. insightKR: 한국어 투자 인사이트 (15-25자, 핵심 영향만. 예: "AI 인프라 지출 확대 → NVDA 수혜 지속")
2. insightEN: English investment insight (15-25 words, key impact. e.g. "AI infra spending surge benefits NVDA long-term")
3. insightJP: 日本語投資インサイト (15-25文字, 核心的影響のみ)
4. sentiment: "positive" | "negative" | "neutral" (based on actual market impact, not headline tone)
5. summaryKR: 한국어 번역 제목 (10-20자)
6. summaryJP: 日本語翻訳タイトル (10-20文字)

Also provide overallSentiment: "BULLISH" | "BEARISH" | "MIXED" | "NEUTRAL" based on the aggregate news tone.

Output MUST be valid JSON (no markdown):
{ "items": [ { "id": 0, "summaryKR": "...", "summaryJP": "...", "insightKR": "...", "insightEN": "...", "insightJP": "...", "sentiment": "..." } ], "overallSentiment": "..." }`;

                        const bedrockResult = await callBedrock({
                            system: 'You are SIGNUM Intelligence, an elite financial analyst. Return ONLY valid JSON. COMPLIANCE: OBSERVER only — use observational language (observed, noted, indicates). NEVER use predictive language (will, should, recommended). No investment advice. '
                                // ★2026-10-10 Haiku 5.5 가 한국어 칸에 일본어 가나를 섞고(«티ム»·«ジスカラー») 회사명을 소리 나는 대로 옮겼다(10건 중 2건, 규칙을 넣으면 30/30). 현행 모델에도 해가 없는 문장.
                                + 'LANGUAGE RULES: write Korean fields in Hangul only and never insert Japanese kana or Chinese characters; write Japanese fields in Japanese only. Keep company names, tickers and other English proper nouns in their original Latin spelling in every language field (for example Zscaler, Palantir, Goldman Sachs); never transliterate them by sound into Hangul or katakana.',
                            userPrompt,
                            maxTokens: 4096,
                            temperature: 0.3,
                            timeoutMs: 30000,
                            label: 'Snapshot/News',
                            expectJson: true,   // ★2026-10-10 사다리 출구 가드
                            locale: 'multi',
                            validate: multiLangJsonGate('IntelSnapshot', userPrompt, { keys: ['items'], structured: true }),   // ★2026-10-10 구조 + 한·영·일 칸의 언어 혼입·거절·금액 자릿수
                        });

                        const parsed = restoreCommonTermsDeep(JSON.parse(bedrockResult.text));   // ★2026-10-10 금융 공통어 음차 출구 복원
                        const aiItems = parsed.items || [];
                        newsSentimentOverall = parsed.overallSentiment || 'NEUTRAL';

                        newsDigest = uniqueNews.slice(0, 6).map((n, i) => {
                            const ai = aiItems.find((a: any) => a.id === i) || {};
                            return {
                                headline: n.headline,
                                summaryKR: ai.summaryKR || n.summaryKR || n.headline,
                                summaryJP: ai.summaryJP || n.summaryJP || n.headline,
                                insightKR: ai.insightKR || '',
                                insightEN: ai.insightEN || '',
                                insightJP: ai.insightJP || '',
                                source: n.source,
                                sentiment: ai.sentiment || n.sentiment || 'neutral',
                                tickers: n.relatedTickers?.filter(t => tickers.includes(t)) || [],
                                publishedAt: n.publishedAt,
                            };
                        });
                        console.log(`[Snapshot] News Digest (Bedrock): ${newsDigest.length} items, overall: ${newsSentimentOverall}`);
                    } catch (aiErr: any) {
                        newsDebugInfo = `Bedrock failed: ${aiErr.message || aiErr}`;
                        console.warn('[Snapshot] Bedrock insight generation failed, using raw news:', aiErr);
                        newsDigest = uniqueNews.slice(0, 6).map(n => ({
                            headline: n.headline,
                            summaryKR: n.summaryKR || n.headline,
                            summaryJP: n.summaryJP || n.headline,
                            insightKR: '',
                            insightEN: '',
                            insightJP: '',
                            source: n.source,
                            sentiment: n.sentiment || 'neutral',
                            tickers: n.relatedTickers?.filter(t => tickers.includes(t)) || [],
                            publishedAt: n.publishedAt,
                        }));
                    }
                } else {
                    // No AWS credentials — raw news only
                    newsDigest = uniqueNews.slice(0, 6).map(n => ({
                        headline: n.headline,
                        summaryKR: n.summaryKR || n.headline,
                        summaryJP: n.summaryJP || n.headline,
                        insightKR: '',
                        insightEN: '',
                        insightJP: '',
                        source: n.source,
                        sentiment: n.sentiment || 'neutral',
                        tickers: n.relatedTickers?.filter(t => tickers.includes(t)) || [],
                        publishedAt: n.publishedAt,
                    }));
                }
            }
        } catch (newsErr) {
            console.warn('[Snapshot] News fetch failed, skipping digest:', newsErr);
        }

        const sectorSummary: SectorSummary = {
            avg_alpha: Math.round(avgAlpha * 10) / 10,
            gainers,
            losers,
            dominant_regime: dominantRegime,
            avg_pcr: Math.round(avgPcr * 100) / 100,
            total_gex: totalGex,
            gamma: gammaFacts(tickerSnapshots.some(t => Number.isFinite(t.gex)) ? totalGex : null, null),
            outlook,
            next_day_briefing_kr: briefingResult.legacy,
            briefing: briefingResult.briefing,
            newsDigest: newsDigest.length > 0 ? newsDigest : undefined,
            newsSentimentOverall: newsDigest.length > 0 ? newsSentimentOverall : undefined,
            macroContext,
        };

        const snapshotData: SnapshotData = {
            meta: {
                modelVersion: GAMMA_MODEL_VERSION,
                snapshot_timestamp: now.toISOString(),
                sector,
                locked_until: nextClose.toISOString(),
                close_source: closeBasisCount,
                ...(typeof liveData.meta?.cacheAgeSec === 'number' && Number.isFinite(liveData.meta.cacheAgeSec)
                    && ['hit', 'stale', 'miss'].includes(liveData.meta.cache)
                    ? { fast_cache_age_sec: liveData.meta.cacheAgeSec } : {}),
            },
            tickers: tickerSnapshots,
            sector_summary: sectorSummary,
        };

        // ── Save to Supabase ──
        const result = await saveSnapshot(sector, snapshotDate, snapshotData);

        if (!result.success) {
            return NextResponse.json(
                { error: 'Failed to save snapshot', details: result.error },
                { status: 500 }
            );
        }

        return NextResponse.json({
            success: true,
            sector,
            snapshot_date: snapshotDate,
            tickers_count: tickerSnapshots.length,
            outlook: sectorSummary.outlook,
            news_count: newsDigest.length,
            news_sentiment: newsSentimentOverall,
            news_debug: newsDebugInfo || 'OK',
        });

    } catch (e: any) {
        console.error('[Snapshot API] POST error:', e);
        return NextResponse.json(
            { error: 'Failed to create snapshot', message: e.message },
            { status: 500 }
        );
    }
}

// ============================================================================
// AI Verdict Generation (rule-based, using available indicators)
// ============================================================================

function generateVerdict(q: any): string {
    const score = q.alphaScore || 0;
    const gex = q.gex || 0;
    const pcr = q.pcr || 1;
    const changePct = q.changePct || 0;
    const rsi = q.rsi || 0;
    const rvol = q.rvol || 0;

    // Strong signals
    if (score >= 70 && pcr < 0.7 && changePct > 1) return 'OVERSOLD_ZONE';
    if (score < 30 && pcr > 1.3 && changePct < -1) return 'ELEVATED_RISK';
    if (score >= 60 && gex < 0 && pcr < 0.8) return 'OVERSOLD_ZONE';
    if (score < 40 && gex < 0 && pcr > 1.1) return 'OVERBOUGHT_ZONE';

    // RSI-driven signals
    if (rsi > 0 && rsi < 30 && changePct < -1 && score >= 40) return 'OVERSOLD_ZONE';
    if (rsi > 70 && changePct > 2) return 'OVERBOUGHT_ZONE';
    if (rsi > 0 && rsi < 25 && pcr < 0.8) return 'OVERSOLD_ZONE';

    // Moderate signals
    if (changePct > 2 && pcr < 0.6) return 'OVERBOUGHT_ZONE';
    if (changePct < -2 && score >= 50) return 'OVERSOLD_ZONE';

    // RVOL conviction modifier
    if (rvol > 1.5 && changePct < -1.5 && score >= 45) return 'OVERSOLD_ZONE';
    if (rvol > 1.5 && changePct > 2 && pcr > 0.9) return 'OVERBOUGHT_ZONE';

    return 'HOLD';
}

function generateAnalysisKR(q: any, verdict: string): string {
    const t = q.ticker;
    const gex = q.gex || 0;
    const pcr = q.pcr || 1;
    const regime = gammaLabel(q.gex);
    const changePct = (q.changePct || 0).toFixed(2);
    const maxPain = q.maxPain || 0;
    const price = q.price || 0;
    const callWall = q.callWall || 0;
    const putFloor = q.putFloor || 0;
    const rsi = q.rsi || 0;
    const rvol = q.rvol || 0;

    const regimeKR = regime === 'LONG' ? 'Long Gamma(변동성 억제)' :
        regime === 'SHORT' ? 'Short Gamma(변동성 확대)' : '중립';

    const pcrKR = pcr < 0.7 ? '강세 포지셔닝' :
        pcr > 1.2 ? '약세 포지셔닝' : '균형 포지셔닝';

    const maxPainDist = maxPain > 0 ? ((price - maxPain) / maxPain * 100).toFixed(1) : '0';
    const maxPainDir = parseFloat(maxPainDist) > 0 ? '상단' : '하단';

    // RSI description
    let rsiNote = '';
    if (rsi > 0) {
        const rsiVal = Math.round(rsi);
        if (rsi < 30) rsiNote = ` RSI ${rsiVal}(과매도).`;
        else if (rsi > 70) rsiNote = ` RSI ${rsiVal}(과매수).`;
        else rsiNote = ` RSI ${rsiVal}.`;
    }

    // RVOL description
    let rvolNote = '';
    if (rvol > 0) {
        const rvolVal = rvol.toFixed(1);
        if (rvol > 1.5) rvolNote = ` RVOL ${rvolVal}x(거래량 급증).`;
        else if (rvol < 0.5) rvolNote = ` RVOL ${rvolVal}x(거래량 부진).`;
        else rvolNote = ` RVOL ${rvolVal}x.`;
    }

    // Key level proximity
    let levelNote = '';
    if (callWall > 0 && price > 0) {
        const distToWall = ((callWall - price) / price * 100).toFixed(1);
        if (parseFloat(distToWall) < 2 && parseFloat(distToWall) > 0) {
            levelNote = ` Call Wall $${callWall} 근접(${distToWall}%), 돌파 시 감마스퀴즈 가능.`;
        }
    }
    if (putFloor > 0 && price > 0) {
        const distToFloor = ((price - putFloor) / price * 100).toFixed(1);
        if (parseFloat(distToFloor) < 2 && parseFloat(distToFloor) > 0) {
            levelNote = ` Put Floor $${putFloor} 근접(${distToFloor}%), 하방 지지 예상.`;
        }
    }

    const verdictKR: Record<string, string> = {
        'OVERSOLD_ZONE': '과매도 영역 진입 관측',
        'HOLD': '중립 구간 관측',
        'ELEVATED_RISK': '리스크 지표 상승 관측',
        'OVERBOUGHT_ZONE': '과매수 영역 진입 관측',
    };

    return `${changePct > '0' ? '▲' : '▼'} ${changePct}%.${rsiNote}${rvolNote} ${regimeKR}. PCR ${pcr.toFixed(2)} (${pcrKR}).${maxPain > 0 ? ` Max Pain $${maxPain} 대비 ${maxPainDir} ${Math.abs(parseFloat(maxPainDist))}% 마감.` : ''}${levelNote} [${verdictKR[verdict] || verdict}]`;
}

function generateNextDayBriefing(
    tickers: TickerSnapshot[],
    summary: { dominantRegime: string; avgPcr: number; totalGex: number; gainers: number; losers: number; outlook: string }
): { legacy: string; briefing: BriefingData } {
    // ⚠️ 등락률을 못 잰 종목이 섞이면 「주도주」·「최대 낙폭」이 거짓이 된다.
    //    (null 을 0 으로 두면 못 잰 종목이 보합처럼 한가운데 끼어든다)
    //    측정된 종목만으로 순위를 매기고, 하나도 없으면 브리핑을 만들지 않는다.
    const measured = tickers.filter(
        (t): t is TickerSnapshot & { change_pct: number } =>
            t.change_pct != null && Number.isFinite(t.change_pct)
    );
    if (!measured.length) {
        const msg = '세션 등락 데이터를 확인할 수 없어 브리핑을 생성하지 않았습니다.';
        return {
            legacy: msg,
            briefing: {
                headline: msg,
                headlineEN: 'Session change data unavailable — briefing not generated.',
                headlineJP: 'セッション騰落データが確認できず、ブリーフィングは生成されていません。',
                bullets: [], bulletsEN: [], bulletsJP: [],
                watchpoints: [], watchpointsEN: [], watchpointsJP: [],
            },
        };
    }
    const sorted = [...measured].sort((a, b) => b.change_pct - a.change_pct);
    const topGainer = sorted[0];
    const topLoser = sorted[sorted.length - 1];

    const regimeKR = summary.dominantRegime === 'UNKNOWN' ? '—' : summary.dominantRegime === 'LONG' ? 'Long Gamma (변동성 억제)' : 'Short Gamma (변동성 확대 가능)';
    const regimeEN = summary.dominantRegime === 'UNKNOWN' ? '—' : summary.dominantRegime === 'LONG' ? 'Long Gamma (volatility suppressed)' : 'Short Gamma (volatility expansion possible)';
    const regimeJP = summary.dominantRegime === 'UNKNOWN' ? '—' : summary.dominantRegime === 'LONG' ? 'ロングガンマ（変動性抑制）' : 'ショートガンマ（変動性拡大可能）';

    const outlookKR = summary.outlook === 'BULLISH' ? '강세 편향' : summary.outlook === 'BEARISH' ? '약세 편향' : '중립';
    const outlookEN = summary.outlook === 'BULLISH' ? 'bullish bias' : summary.outlook === 'BEARISH' ? 'bearish bias' : 'neutral';
    const outlookJP = summary.outlook === 'BULLISH' ? '強気偏向' : summary.outlook === 'BEARISH' ? '弱気偏向' : '中立';

    const gammaCount = tickers.filter(t => gammaLabel(t.gex) === 'LONG').length;
    const shortCount = tickers.filter(t => gammaLabel(t.gex) === 'SHORT').length;

    // ── Legacy string (backward compat) ──
    let legacy = `세션 결과: ${summary.gainers}↑ ${summary.losers}↓. `;
    legacy += `주도주 ${topGainer.ticker}(${topGainer.change_pct >= 0 ? '+' : ''}${topGainer.change_pct.toFixed(2)}%), `;
    legacy += `약세 ${topLoser.ticker}(${topLoser.change_pct.toFixed(2)}%). `;
    legacy += `감마 환경: ${summary.dominantRegime === 'SHORT' ? shortCount : gammaCount}/${tickers.length} ${regimeKR}. `;
    legacy += `PCR 평균 ${summary.avgPcr.toFixed(2)} → ${outlookKR}. `;

    // ── Structured briefing (3 languages) ──
    const allDown = summary.gainers === 0;
    const allUp = summary.losers === 0;
    const chgStr = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

    // Headlines
    let headline = '', headlineEN = '', headlineJP = '';
    if (allUp) {
        headline = `전 종목 상승 — ${topGainer.ticker} ${chgStr(topGainer.change_pct)} 선도, 리스크 온 모드`;
        headlineEN = `All stocks up — ${topGainer.ticker} ${chgStr(topGainer.change_pct)} leading, risk-on mode`;
        headlineJP = `全銘柄上昇 — ${topGainer.ticker} ${chgStr(topGainer.change_pct)} 主導、リスクオンモード`;
    } else if (allDown) {
        headline = `전 종목 하락 — ${topLoser.ticker} ${topLoser.change_pct.toFixed(2)}% 최대 낙폭, 방어적 환경 관측`;
        headlineEN = `All stocks down — ${topLoser.ticker} ${topLoser.change_pct.toFixed(2)}% largest drop, defensive environment observed`;
        headlineJP = `全銘柄下落 — ${topLoser.ticker} ${topLoser.change_pct.toFixed(2)}% 最大下落幅、防御的環境観測`;
    } else if (summary.gainers <= 2) {
        headline = `${topGainer.ticker} 주도 반등, 그러나 ${tickers.length}종 중 ${summary.losers}종 하락 — 변동성 지속 관측`;
        headlineEN = `${topGainer.ticker}-led rebound, but ${summary.losers} of ${tickers.length} still down — volatility persists`;
        headlineJP = `${topGainer.ticker}主導の反発、しかし${tickers.length}銘柄中${summary.losers}銘柄下落 — 変動性継続観測`;
    } else {
        headline = `${summary.gainers}종 상승 vs ${summary.losers}종 하락 — ${outlookKR} 장세, 혼조 환경 관측`;
        headlineEN = `${summary.gainers} up vs ${summary.losers} down — ${outlookEN} market, mixed conditions observed`;
        headlineJP = `${summary.gainers}銘柄上昇 vs ${summary.losers}銘柄下落 — ${outlookJP}相場、混在環境観測`;
    }

    // Bullets (KR / EN / JP)
    const bullets: string[] = [];
    const bulletsEN: string[] = [];
    const bulletsJP: string[] = [];

    // Bullet 1: Leader & Laggard
    if (topGainer.change_pct > 0) {
        bullets.push(`📈 주도주: <mark>${topGainer.ticker} ${chgStr(topGainer.change_pct)}</mark>${summary.gainers === 1 ? ', 유일한 상승 종목' : ` 외 ${summary.gainers - 1}종 상승`}`);
        bulletsEN.push(`📈 Leader: <mark>${topGainer.ticker} ${chgStr(topGainer.change_pct)}</mark>${summary.gainers === 1 ? ', sole gainer' : ` and ${summary.gainers - 1} others up`}`);
        bulletsJP.push(`📈 主導株: <mark>${topGainer.ticker} ${chgStr(topGainer.change_pct)}</mark>${summary.gainers === 1 ? '、唯一の上昇銘柄' : ` 他${summary.gainers - 1}銘柄上昇`}`);
    } else {
        bullets.push(`📉 전 종목 하락: 최소 낙폭 <mark>${topGainer.ticker} ${topGainer.change_pct.toFixed(2)}%</mark>`);
        bulletsEN.push(`📉 All down: smallest drop <mark>${topGainer.ticker} ${topGainer.change_pct.toFixed(2)}%</mark>`);
        bulletsJP.push(`📉 全銘柄下落: 最小下落幅 <mark>${topGainer.ticker} ${topGainer.change_pct.toFixed(2)}%</mark>`);
    }

    // Bullet 2: Gamma Regime
    const regimeEmoji = summary.dominantRegime === 'LONG' ? '🛡️' : '⚡';
    if (gammaCount === tickers.length || shortCount === tickers.length) {
        bullets.push(`${regimeEmoji} 감마 환경: 전 종목 <mark>${summary.dominantRegime === 'LONG' ? 'Long Gamma' : 'Short Gamma'}</mark> — ${summary.dominantRegime === 'LONG' ? '변동성 억제 구간' : '변동성 확대 구간'}`);
        bulletsEN.push(`${regimeEmoji} Gamma: All <mark>${summary.dominantRegime === 'LONG' ? 'Long Gamma' : 'Short Gamma'}</mark> — ${summary.dominantRegime === 'LONG' ? 'volatility suppressed' : 'volatility expansion zone'}`);
        bulletsJP.push(`${regimeEmoji} ガンマ: 全銘柄 <mark>${summary.dominantRegime === 'LONG' ? 'ロングガンマ' : 'ショートガンマ'}</mark> — ${summary.dominantRegime === 'LONG' ? '変動性抑制区間' : '変動性拡大区間'}`);
    } else {
        bullets.push(`${regimeEmoji} 감마 환경: ${gammaCount}/${tickers.length} Long Gamma, <mark>${shortCount}종 Short Gamma</mark> — 혼조세`);
        bulletsEN.push(`${regimeEmoji} Gamma: ${gammaCount}/${tickers.length} Long, <mark>${shortCount} Short Gamma</mark> — mixed`);
        bulletsJP.push(`${regimeEmoji} ガンマ: ${gammaCount}/${tickers.length} ロング, <mark>${shortCount}銘柄ショートガンマ</mark> — 混在`);
    }

    // Bullet 3: PCR & Outlook
    const pcrEmoji = summary.avgPcr < 0.8 ? '🟢' : summary.avgPcr > 1.2 ? '🔴' : '🟡';
    bullets.push(`${pcrEmoji} PCR 평균 <mark>${summary.avgPcr.toFixed(2)}</mark> → ${outlookKR}. ${summary.avgPcr < 0.8 ? '콜 우위 — 상방 기대' : summary.avgPcr > 1.2 ? '풋 우위 — 하방 압력' : '옵션 시장 중립적 포지셔닝'}`);
    bulletsEN.push(`${pcrEmoji} Avg PCR <mark>${summary.avgPcr.toFixed(2)}</mark> → ${outlookEN}. ${summary.avgPcr < 0.8 ? 'Call dominance — upside expected' : summary.avgPcr > 1.2 ? 'Put dominance — downside pressure' : 'Options market neutral positioning'}`);
    bulletsJP.push(`${pcrEmoji} PCR平均 <mark>${summary.avgPcr.toFixed(2)}</mark> → ${outlookJP}。${summary.avgPcr < 0.8 ? 'コール優位 — 上方期待' : summary.avgPcr > 1.2 ? 'プット優位 — 下方圧力' : 'オプション市場中立的ポジショニング'}`);

    // Bullet 4: Volume analysis
    const highVolTickers = tickers.filter(t => (t.rvol || 0) > 1.3);
    const lowVolTickers = tickers.filter(t => (t.rvol || 0) > 0 && (t.rvol || 0) < 0.7);
    if (highVolTickers.length > 0) {
        const volStr = highVolTickers.map(t => `${t.ticker} ${(t.rvol || 0).toFixed(1)}x`).join(', ');
        bullets.push(`📊 거래량 주목: ${volStr} — 평소 대비 높은 거래량, 추세 가속 가능`);
        bulletsEN.push(`📊 Volume alert: ${volStr} — above-average volume, trend acceleration possible`);
        bulletsJP.push(`📊 出来高注目: ${volStr} — 通常比高出来高、トレンド加速可能`);
    } else if (lowVolTickers.length > 0) {
        const volStr = lowVolTickers.map(t => `${t.ticker} ${(t.rvol || 0).toFixed(1)}x`).join(', ');
        bullets.push(`📊 거래량 감소: ${volStr} — 관망세 우세, 방향 결정 대기`);
        bulletsEN.push(`📊 Low volume: ${volStr} — wait-and-see dominates, direction pending`);
        bulletsJP.push(`📊 出来高減少: ${volStr} — 様子見優勢、方向性待ち`);
    }

    // Bullet 5: RSI extremes
    const oversold = tickers.filter(t => (t.rsi || 50) < 35);
    const overbought = tickers.filter(t => (t.rsi || 50) > 70);
    if (oversold.length > 0) {
        const rsiStr = oversold.map(t => `<mark>${t.ticker} RSI ${Math.round(t.rsi || 0)}</mark>`).join(', ');
        bullets.push(`⚠️ RSI 과매도 구간: ${rsiStr} — 기술적 반등 가능성 영역`);
        bulletsEN.push(`⚠️ RSI oversold: ${rsiStr} — potential technical bounce`);
        bulletsJP.push(`⚠️ RSI売られ過ぎ: ${rsiStr} — テクニカル反発の可能性`);
    } else if (overbought.length > 0) {
        const rsiStr = overbought.map(t => `<mark>${t.ticker} RSI ${Math.round(t.rsi || 0)}</mark>`).join(', ');
        bullets.push(`⚠️ RSI 과매수 구간: ${rsiStr} — 과열 영역 진입 관측`);
        bulletsEN.push(`⚠️ RSI overbought: ${rsiStr} — profit-taking pressure expected`);
        bulletsJP.push(`⚠️ RSI買われ過ぎ: ${rsiStr} — 利確売り圧力予想`);
    } else {
        const avgRsi = tickers.reduce((s, t) => s + (t.rsi || 50), 0) / tickers.length;
        bullets.push(`📐 RSI 평균 <mark>${Math.round(avgRsi)}</mark> — 과열/과매도 구간 아님, 중립 모멘텀`);
        bulletsEN.push(`📐 Avg RSI <mark>${Math.round(avgRsi)}</mark> — no extremes, neutral momentum`);
        bulletsJP.push(`📐 RSI平均 <mark>${Math.round(avgRsi)}</mark> — 過熱/売られ過ぎなし、中立モメンタム`);
    }

    // Bullet 6: Alpha score distribution
    const avgAlpha = tickers.reduce((s, t) => s + (t.alpha_score || 0), 0) / tickers.length;
    const gradeA = tickers.filter(t => t.grade === 'A' || t.grade === 'B').length;
    const gradeList = tickers.filter(t => t.grade === 'A' || t.grade === 'B').map(t => t.ticker).join(',');
    bullets.push(`🏆 Alpha 평균 <mark>${Math.round(avgAlpha)}</mark> — ${gradeA > 0 ? `B등급↑ ${gradeA}종목 (${gradeList})` : '전 종목 C등급 이하, 전반적 약세'}`);
    bulletsEN.push(`🏆 Avg Alpha <mark>${Math.round(avgAlpha)}</mark> — ${gradeA > 0 ? `${gradeA} B-grade+ (${gradeList})` : 'all below C-grade, overall weakness'}`);
    bulletsJP.push(`🏆 Alpha平均 <mark>${Math.round(avgAlpha)}</mark> — ${gradeA > 0 ? `B等級↑ ${gradeA}銘柄 (${gradeList})` : '全銘柄C等級以下、全般的弱勢'}`);

    // Watchpoints (KR / EN / JP)
    const watchpoints: string[] = [];
    const watchpointsEN: string[] = [];
    const watchpointsJP: string[] = [];

    // 옵션 레벨을 못 잰 종목은 「근접하지 않음」이 아니라 「판정 불가」다.
    // 타입 가드로 걸러 두면 아래 계산이 전부 안전해진다.
    type WithWall = TickerSnapshot & { call_wall: number; close_price: number };
    type WithFloor = TickerSnapshot & { put_floor: number; close_price: number };

    const nearCallWall = tickers.filter((t): t is WithWall =>
        t.call_wall != null && t.call_wall > 0 && t.close_price != null && t.close_price > 0 &&
        ((t.call_wall - t.close_price) / t.close_price * 100) < 3
    );
    nearCallWall.forEach(t => {
        const dist = ((t.call_wall - t.close_price) / t.close_price * 100).toFixed(1);
        watchpoints.push(`🎯 ${t.ticker} Call Wall $${t.call_wall} 근접 (${dist}%), 돌파 시 감마 스퀴즈 가능`);
        watchpointsEN.push(`🎯 ${t.ticker} near Call Wall $${t.call_wall} (${dist}%), gamma squeeze possible on breakout`);
        watchpointsJP.push(`🎯 ${t.ticker} コールウォール $${t.call_wall} 接近 (${dist}%)、突破時ガンマスクイーズ可能`);
    });

    const nearPutFloor = tickers.filter((t): t is WithFloor =>
        t.put_floor != null && t.put_floor > 0 && t.close_price != null && t.close_price > 0 &&
        ((t.close_price - t.put_floor) / t.close_price * 100) < 3
    );
    nearPutFloor.forEach(t => {
        const dist = ((t.close_price - t.put_floor) / t.close_price * 100).toFixed(1);
        watchpoints.push(`🛡️ ${t.ticker} Put Floor $${t.put_floor} 근접 (${dist}%), 하방 지지 예상`);
        watchpointsEN.push(`🛡️ ${t.ticker} near Put Floor $${t.put_floor} (${dist}%), downside support expected`);
        watchpointsJP.push(`🛡️ ${t.ticker} プットフロア $${t.put_floor} 接近 (${dist}%)、下方支持予想`);
    });

    if (watchpoints.length === 0) {
        watchpoints.push(`📊 주요 옵션 레벨 근접 종목 없음 — 레인지 내 등락 예상`);
        watchpointsEN.push(`📊 No tickers near key option levels — range-bound movement expected`);
        watchpointsJP.push(`📊 主要オプションレベル接近銘柄なし — レンジ内変動予想`);
    }

    // Legacy string watchpoints
    if (nearCallWall.length > 0) {
        legacy += `관전 포인트: ${nearCallWall.map(t => `${t.ticker} Call Wall $${t.call_wall} 근접`).join(', ')}.`;
    }

    return {
        legacy,
        briefing: {
            headline, headlineEN, headlineJP,
            bullets, bulletsEN, bulletsJP,
            watchpoints, watchpointsEN, watchpointsJP,
        }
    };
}

