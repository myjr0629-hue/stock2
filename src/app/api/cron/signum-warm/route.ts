// ============================================================================
// SIGNUM 앱 캐시 워머 — 「이관 후 로딩이 느려졌다」의 실제 해법.
// ----------------------------------------------------------------------------
// 대표 지적: 「이전과 비교했을 때 로딩이 느려졌다」
//
// 실측(2026-08-31 프로덕션):
//   /api/dashboard/unified   웜 243~274ms  ·  콜드 2.1s / 3.5s / **6.5s**
//   /api/command/unified     웜 227ms      ·  콜드 741ms
//   /api/live/ticker         웜 277ms      ·  콜드 665ms
//   → 느린 호출은 전부 «콜드»였다. 응답은 7KB·redis-hit 인데도 초가 걸린다.
//     서버리스 함수가 트래픽이 얇으면 금방 식고, 폰에서 앱을 새로 열 때마다
//     사용자가 그 콜드스타트를 그대로 맞는다.
//
// UC 가 겪은 것과 같은 문제다(uc-warm 참조). 해법도 같다 —
// 스케줄로 계속 두드려 **함수와 Redis 를 둘 다 데워 둔다.**
//
// ⚠️ 목적은 «데우기»이지 데이터 생성이 아니다. 응답은 버리고, 실패해도
//    조용히 넘어간다. 이 라우트가 앱 동작에 영향을 주면 안 된다.
// ============================================================================
import { NextResponse } from 'next/server';
import { adminAuthorized } from '@/lib/ai/adminAuth';
import { setInCache, getFromCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';
// 60초면 느린 회차에 뒤쪽(차트·종목 화면)을 데우기 전에 끊긴다 — 크론 간격(5분) 안에서 여유를 둔다
export const maxDuration = 180;

// 칩에 먼저 뜨는 순서와 같다(cmd/flow 의 POPULAR_TICKERS 상위).
// 전부 데우면 크론이 길어진다 — 실제로 가장 많이 눌리는 앞쪽만.
const WARM_TICKERS = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'GOOGL'];

/**
 * ★ [2026-09-04] 차트 전용 데우기 목록.
 *
 *   대표 지적: 「다른 부분은 잘 나오는데 **차트가 늦다**. SPY 같은 것도 여전히 늦다」.
 *   원인은 단순했다 — 이 워머가 ticker·analyst·fundamentals·earnings·unified 는
 *   데우면서 **`/api/chart` 만 빼놓고 있었다.** 그래서 화면의 다른 칸은 웜인데
 *   차트만 매번 콜드였다(실측 콜드: IWM 4.56s · QQQ 2.73s · GOOGL 3.52s).
 *
 *   차트는 벤더 «1콜»이라 싸다(분봉 1회). 그래서 무거운 4종 엔드포인트보다
 *   목록을 넓게 가져간다 — 화면의 칩(POPULAR_TICKERS) 전부 + 주요 ETF.
 *   5분마다 데우고 라우트 보관은 10분이므로 항상 웜이다.
 */
const WARM_CHART_TICKERS = [
    'NVDA', 'TSLA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'SPY', 'QQQ',
    'AMD', 'MU', 'IWM', 'AVGO', 'PLTR', 'NFLX', 'COIN',
];
const WARM_LOCALES = ['ko', 'en', 'ja'] as const;

/** 분석 캐시를 데울 종목 — Intel M7 화면이 «전부 적중»해야 빠른 경로를 탄다. */
const WARM_ANALYSIS_TICKERS = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META', 'TSLA'];

function baseUrl(): string {
    // ⚠️ 내부 self-call 은 «공개 도메인»으로 쳐야 한다. 크론은 보호된 호스트에서
    //    돌기 때문에 request origin 을 쓰면 자기 자신을 못 부른다(전에 겪었다).
    return process.env.NEXT_PUBLIC_SITE_URL || 'https://www.signumhq.com';
}

// ══════════════════════════════════════════════════════════════
// [2026-08-31] 데우는 김에 «값도 본다».
//
// 대표 지적: 「왜 말할 때마다 찾는 것이야? 처음부터 완벽하게 하도록 해」
//   검사기를 만들어 놓고 «부르면 돌리는» 상태면 결국 대표가 먼저 발견한다.
//   워머는 이미 49개 엔드포인트의 응답을 받고 있다 — 버리지 말고 검사한다.
//
// 항목은 우리가 실제로 겪은 실패에서 왔다. 위반은 Redis(`signum:audit:last`)에
// 남겨 어느 세션에서든 즉시 읽을 수 있게 한다.
// ══════════════════════════════════════════════════════════════
function inspect(path: string, body: any): string[] {
    const bad: string[] = [];
    // ⚠️ `Number(null)===0` 이라 null 이 0 으로 통과한다. 먼저 거른다.
    const n = (v: any) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    if (!body || typeof body !== 'object') return [`${path} 본문이 JSON 이 아니다`];
    if ((body as any).error) return [`${path} error: ${String(JSON.stringify((body as any).error)).slice(0, 80)}`];

    if (path.startsWith('/api/live/ticker')) {
        const base = n(body.prices?.prevRegularClose);
        const price = n(body.price);
        const vw = n(body.vwap);
        if (!base) bad.push(`${path} 기준선이 없다`);
        // 기준선이 한 세션 밀리면 여기서 걸린다 (2026-08-31 실제 사고)
        if (base && price && Math.abs(price - base) / base > 0.25) bad.push(`${path} 가격이 기준선에서 25% 이상`);
        // VWAP 이 종가의 1/3 로 «지어지던» 사고
        if (vw && price && Math.abs(price / vw - 3) < 0.25) bad.push(`${path} VWAP 이 가격의 1/3`);
        const bd = body.baseline?.dateET;
        if (bd) { const d = new Date(`${bd}T12:00:00Z`).getUTCDay(); if (d === 0 || d === 6) bad.push(`${path} 기준선 날짜가 주말(${bd})`); }
    }
    if (path.startsWith('/api/debug/guardian')) {
        const s = JSON.stringify(body);
        for (const k of ['rlsi', 'RLSI', 'breadth', 'marketBreadth']) {
            const m = s.match(new RegExp(`"${k}":\\s*([-\\d.]+)`));
            if (m && Number(m[1]) === 0) bad.push(`${path} ${k} 가 0`);
        }
    }
    if (path.startsWith('/api/intel/snapshot')) {
        const s = JSON.stringify(body);
        if (/"tickers":\s*\[\s*\]/.test(s) || /"items":\s*\[\s*\]/.test(s)) bad.push(`${path} 종목 목록이 비었다`);
    }
    if (path.startsWith('/api/market/movers')) {
        const up = (body as any).gainers || [], dn = (body as any).losers || [];
        if (!up.length && !dn.length) bad.push(`${path} 상승·하락이 둘 다 비었다`);
        if (up.some((r: any) => (n(r.changePercent) ?? 0) < 0)) bad.push(`${path} 상승 목록에 하락 종목`);
        if (dn.some((r: any) => (n(r.changePercent) ?? 0) > 0)) bad.push(`${path} 하락 목록에 상승 종목`);
    }
    return bad;
}

async function warm(path: string): Promise<{ path: string; ok: boolean; ms: number; bad: string[] }> {
    const t0 = Date.now();
    try {
        const res = await fetch(`${baseUrl()}${path}`, {
            signal: AbortSignal.timeout(20_000),
            cache: 'no-store',
            headers: {
                ...(process.env.VERCEL_AUTOMATION_BYPASS_SECRET
                    ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
                    : {}),
            },
        });
        // 검사 대상만 파싱한다 — 나머지는 데우기만 하면 되므로 본문을 버린다
        const CHECKED = /\/api\/(live\/ticker|debug\/guardian|intel\/snapshot|market\/movers)/;
        let bad: string[] = [];
        if (CHECKED.test(path)) {
            const body = await res.json().catch(() => null);
            bad = res.ok ? inspect(path, body) : [`${path} HTTP ${res.status}`];
        } else {
            await res.arrayBuffer();
        }
        return { path, ok: res.ok, ms: Date.now() - t0, bad };
    } catch {
        return { path, ok: false, ms: Date.now() - t0, bad: [] };
    }
}

export async function GET(request: Request) {
    if (!adminAuthorized(request.headers)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const t0 = Date.now();

    const paths: string[] = [
        // Dashboard 화면
        '/api/dashboard/unified',
        '/api/live/market',
        '/api/market/index-close',
        '/api/market/movers',
        '/api/market/macro',
        `/api/live/quotes?symbols=${WARM_TICKERS.join(',')}`,
        // Guardian 화면
        '/api/debug/guardian',
        // ?repair=1 — 폴백(source: template*)이 앉아 있으면 진짜 AI 로 교체를 시도한다.
        //   사용자 요청에는 절대 이 작업을 태우지 않는다(최대 55초). 크론만 진다.
        '/api/guardian/briefing?repair=1',
        '/api/guardian/economic-calendar',
        '/api/guardian/fedwatch',
        '/api/guardian/news-digest',
        // Intel 화면 — 섹터별로 캐시가 갈린다
        '/api/intel/cross-sector-brief',
        ...['m7', 'silicon_core', 'power_matrix', 'bio_pulse', 'cloud_fortress'].map((s) => `/api/intel/snapshot?sector=${s}`),
    ];
    // ★ [2026-09-09] 분석 캐시(cache:analysis:*)를 «실제로» 갱신한다.
    //   이 캐시는 Intel M7·섹터·대시보드·티커 SSR 이 그대로 읽는다. 그런데
    //   이걸 채우는 크론이 없어서 전 종목이 24~35시간 전 값이었다.
    //   watchlist/batch 가 유일한 생산자이므로 여기서 주기적으로 부른다.
    //   (읽는 쪽에 나이 판정을 넣었으므로, 안 데우면 매 조회가 재계산이 된다.)
    paths.push(`/api/watchlist/batch?tickers=${WARM_ANALYSIS_TICKERS.join(',')}`);

    // Flow 화면 (대표 종목 하나면 함수가 데워진다)
    paths.push('/api/flow/dark-pool-trades?ticker=NVDA&limit=10');
    paths.push('/api/flow/iv-percentile?t=NVDA');
    paths.push('/api/command/insider?ticker=NVDA');

    for (const t of WARM_TICKERS) {
        paths.push(`/api/live/ticker?t=${t}&chain=0`);
        paths.push(`/api/live/analyst?t=${t}`);
        paths.push(`/api/live/fundamentals?t=${t}`);
        paths.push(`/api/live/earnings?t=${t}`);
    }
    // 차트 — 화면에서 «마지막에 도착하는» 칸이었다. 1콜이라 싸므로 넓게 데운다.
    for (const t of WARM_CHART_TICKERS) paths.push(`/api/chart?symbol=${t}&range=1d`);

    // command/unified 는 로케일별로 캐시가 갈린다 — 셋 다 데워야 ko 만 빠르지 않다.
    for (const t of WARM_TICKERS.slice(0, 3)) {
        for (const l of WARM_LOCALES) paths.push(`/api/command/unified?t=${t}&lang=${l}`);
    }

    // 한꺼번에 다 쏘면 스스로를 느리게 만든다 — 6개씩 끊어서.
    const results: { path: string; ok: boolean; ms: number; bad: string[] }[] = [];
    for (let i = 0; i < paths.length; i += 6) {
        results.push(...await Promise.all(paths.slice(i, i + 6).map(warm)));
    }

    const failed = results.filter((r) => !r.ok);
    const violations = results.flatMap((r) => r.bad);

    // ══════════════════════════════════════════════════════════════
    // ★★ 화면 «빈칸» 감시  [2026-09-04]
    //
    //   대표: 「앞으로 이런 일이 있으면 안 된다」.
    //   오늘 고친 것들의 공통점은 **에러가 안 났다**는 것이다 —
    //   200 OK 인데 값만 비었다. 그래서 기존 검사기(HTTP 상태·속도)로는
    //   한 건도 못 잡았고, 대표가 화면을 보고 알려 줘야 발견됐다.
    //   → 5분마다 «화면이 읽는 필드»의 충족률을 직접 재고, 임계 아래면 남긴다.
    //     사람이 화면을 보기 전에 기계가 먼저 본다.
    // ══════════════════════════════════════════════════════════════
    const tileGaps: string[] = [];
    try {
        const INTEL_TILES: [string, string][] = [
            ['가격', 'price'], ['변화율', 'changePct'], ['GEX', 'gex'], ['PCR', 'pcr'],
            ['SQUEEZE', 'squeezeScore'], ['NET PREM', 'netPremium'], ['PUT FLOOR', 'putFloor'],
            ['CALL WALL', 'callWall'], ['MAX PAIN', 'maxPain'], ['WHALE', 'whaleIndex'],
            ['IV SKEW', 'ivSkew'], ['IMP MOVE', 'impliedMovePct'], ['LIQUIDITY', 'liquidityScore'],
            ['RSI', 'rsi'],
            // ⚠️ DARK POOL 은 제외 — FINRA 원본에 없는 종목이 실제로 있다(HOOD·COIN 등).
            //    «없는 게 맞는 것»을 위반으로 세면 경보가 무의미해진다.
        ];
        const sectors = ['m7', 'silicon_core', 'cloud_fortress'];
        const rowsAll: any[] = [];
        for (const sec of sectors) {
            try {
                const r = await fetch(`${baseUrl()}/api/intel/fast?sector=${sec}`, {
                    cache: 'no-store', headers: { 'user-agent': 'signum-warm' },
                });
                if (r.ok) rowsAll.push(...(((await r.json())?.data) || []));
            } catch { /* 한 섹터가 실패해도 나머지는 잰다 */ }
        }

        // ★★ [2026-09-04] «인텔 종목 상세»는 다른 문을 쓴다 — /api/watchlist/batch.
        //   섹터 목록(intel/fast)만 재고 「99% 충족」이라 보고했는데 상세 카드엔
        //   빈칸이 남아 있었다(대표가 CRWD·ZS 화면으로 발견). 같은 화면인데 문이 둘이다.
        //   검사 단위는 «엔드포인트»가 아니라 «화면»이다 — 두 문을 다 잰다.
        const detailRows: any[] = [];
        for (const tks of [['AAPL', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA'],
                           ['CRWD', 'PANW', 'FTNT', 'ZS', 'S', 'OKTA', 'NET']]) {
            try {
                const r = await fetch(`${baseUrl()}/api/watchlist/batch?mode=full&tickers=${tks.join(',')}`, {
                    cache: 'no-store', headers: { 'user-agent': 'signum-warm' },
                });
                if (r.ok) {
                    for (const x of (((await r.json())?.results) || [])) {
                        if (!x?.error && x?.realtime) detailRows.push({ ticker: x.ticker, ...x.realtime });
                    }
                }
            } catch { /* 한 묶음이 실패해도 나머지는 잰다 */ }
        }
        if (detailRows.length >= 10) {
            for (const [label, key] of INTEL_TILES) {
                const ok = detailRows.filter((x) => x?.[key] !== null && x?.[key] !== undefined).length;
                const pct = Math.round((ok / detailRows.length) * 100);
                if (pct < 90) {
                    const miss = detailRows.filter((x) => x?.[key] == null).map((x) => x.ticker).slice(0, 6);
                    tileGaps.push(`인텔상세 ${label} ${pct}% (${ok}/${detailRows.length}) — ${miss.join(',')}`);
                }
            }
        }
        if (rowsAll.length >= 10) {
            for (const [label, key] of INTEL_TILES) {
                const ok = rowsAll.filter((x) => x?.[key] !== null && x?.[key] !== undefined).length;
                const pct = Math.round((ok / rowsAll.length) * 100);
                // 90% 미만이면 «구조가 깨진 것»으로 본다(개별 종목 결손은 늘 몇 개 있다).
                if (pct < 90) {
                    const miss = rowsAll.filter((x) => x?.[key] == null).map((x) => x.ticker).slice(0, 6);
                    tileGaps.push(`인텔 ${label} ${pct}% (${ok}/${rowsAll.length}) — ${miss.join(',')}`);
                }
            }
            // «정확히 보합»은 재지 못한 것의 지문이다(price === prevClose, 소수점까지)
            const flat = rowsAll.filter((x) => x?.price > 0 && x.price === x.prevClose).length;
            if (flat >= 3) tileGaps.push(`인텔 보합 의심 ${flat}종목 — price === prevClose (기준선 오염 지문)`);
        }
    } catch (e: any) {
        console.warn('[signum-warm] 타일 충족도 검사 실패:', e?.message);
    }
    if (tileGaps.length) {
        console.error(`[signum-warm] ⚠⚠ 화면 빈칸 ${tileGaps.length}건`, tileGaps);
        violations.push(...tileGaps);
    }

    // ══════════════════════════════════════════════════════════════
    // ★ [2026-09-10] 아침 브리핑이 «땜빵»으로 앉아 있지 않은지 본다.
    //
    //   대표가 발견한 상태: 세 로케일 전부 source=template-error 로 11.9시간.
    //   화면은 «차 있어서» 기존 빈칸 검사에 한 건도 안 걸렸다 —
    //   숫자 나열 템플릿도 글자는 멀쩡하기 때문이다.
    //   위에서 ?repair=1 로 교체를 시도했으니, 그러고도 남아 있으면 사람에게 알린다.
    // ══════════════════════════════════════════════════════════════
    try {
        const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
        const etTime = et.getHours() + et.getMinutes() / 60;
        const isWeekday = et.getDay() >= 1 && et.getDay() <= 5;
        // 08:30 ET 전에는 «아직 안 만들어진 것»이 정상이다.
        if (isWeekday && etTime >= 8.5) {
            const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
            const todayUS = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York' });
            const stale: string[] = [];
            for (const loc of ['ko', 'en', 'ja']) {
                const b = await getFromCache<any>(`guardian:morning_briefing:v3:${loc}`);
                if (!b) { stale.push(`${loc}:없음`); continue; }
                const isToday = b.date === todayET || b.date === todayUS;
                if (!isToday) { stale.push(`${loc}:날짜 ${b.date}`); continue; }
                if (String(b.source || '') !== 'claude' || b.degraded === true) {
                    stale.push(`${loc}:${b.source || '?'}`);
                }
            }
            if (stale.length) {
                violations.push(`아침 브리핑이 AI 판이 아니다 — ${stale.join(' / ')} (교체 시도 후에도 남음)`);
            }
        }
    } catch (e: any) {
        console.warn('[signum-warm] 브리핑 검사 실패:', e?.message);
    }

    // 대표가 화면에서 발견하기 전에 잡히게 — 로그와 Redis 양쪽에 남긴다.
    if (violations.length) {
        console.error(`[signum-warm] ⚠ 정합성 위반 ${violations.length}건`, violations.slice(0, 10));
    }
    try {
        await setInCache('signum:audit:last', {
            at: Date.now(), checked: results.length, violations,
        }, 3600);
    } catch { /* 워머가 이것 때문에 죽으면 안 된다 */ }

    return NextResponse.json({
        success: true,
        warmed: results.length,
        failed: failed.length,
        violations,
        slowest: results.slice().sort((a, b) => b.ms - a.ms).slice(0, 3),
        ...(failed.length ? { failures: failed.map((f) => f.path) } : {}),
        totalMs: Date.now() - t0,
    });
}
