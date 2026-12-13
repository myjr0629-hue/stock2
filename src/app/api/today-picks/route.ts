// ============================================================================
// GET /api/today-picks?loc=ko — «✦ AI 오늘 볼 것» 읽기 (2026-10-13)
// ----------------------------------------------------------------------------
//   · 사용자 경로에서 생성을 기다리지 않는다: 저장된 문서를 읽고 FINRA 수치는 같은 저장 원천에서 대조한다(2.2초 예산, 실패 시 날짜가 붙은 저장본 유지). AI·공급사 호출 0.
//   · 2.5초 안에 못 읽으면 빈 응답(카드는 그리지 않는다). 저장소가 멈춰도 응답을 붙잡지 않는다.
//   · 끄기: 레디스 todaypicks:off (재배포 없이) 또는 TODAY_PICKS_OFF=1 → { off: true, items: [] }.
//   · 응답은 그 언어 한 벌(label·asOf·what·why)과 선별 시각뿐 — 내부 사실(facts)은 싣지 않는다.
// ============================================================================
import { NextResponse } from 'next/server';
import { getAuthoritativeCache } from '@/services/redisClient';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { selectGateValue } from '@/lib/app/gateValue';
import { parseMyTickers, selectMyStockCard } from '@/lib/app/gateMyStock';
import { readCachedMarketEarningsCalendar } from '@/services/earningsCalendarService';
import { readImpliedPack } from '@/services/earningsImpliedService';
import { readGateReceipt } from '@/services/gateReceipt';
import { readPicks } from '@/services/todayPicksService';
import { buildView } from '@/lib/todayPicks/view';
import type { Loc } from '@/lib/todayPicks/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const READ_BUDGET_MS = 2_500;
const RECEIPT_START_LIMIT_MS = 1_500;
const RECEIPT_BUDGET_MS = 150;
const HEADERS = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams;
    const locRaw = q.get('loc');
    const loc: Loc = locRaw === 'ko' || locRaw === 'ja' ? locRaw : 'en';
    if (q.get('gateValue') === '1') {
        const start = Date.now();
        let card = null;
        let etDate;
        try {
            const flag = await withinDeadline(() => getAuthoritativeCache<unknown>('gate:value:on'), 1500);
            if (flag.ok && (flag.value === 1 || flag.value === '1')) {
                // ★12/10 내 종목 다음 사건 — «오늘 볼 것» 읽기와 동시에, 캘린더·변동폭 «저장본만»(만들기·공급사 호출·쓰기 0) 800ms 안
                const mine = parseMyTickers(q.get('t'));
                const mineRead = mine.length
                    ? withinDeadline(() => Promise.all([readCachedMarketEarningsCalendar(), readImpliedPack()]), 800).catch(() => null)
                    : Promise.resolve(null);
                const picksRead = withinDeadline(() => readPicks(Date.now(), 'public'), READ_BUDGET_MS).catch(() => null);
                const [got, read] = await Promise.all([mineRead, picksRead]);
                const view = read ? buildView(read.doc, loc, read.off, q.get('ask') === '1' ? true : undefined) : null;
                // 기존 끄기(todaypicks:off·TODAY_PICKS_OFF)는 카드 전체를 끈다 — 내 종목 카드도 같다
                if (read && !read.off && view && !view.off) {
                    const [cal, pack] = got ?? [null, null];
                    if (cal) card = selectMyStockCard(cal.rows || [], pack, mine, loc);
                    if (!card && view) card = selectGateValue(view, loc);
                    // 앱 2.5초 중 왕복·본문 수신에 최소 850ms를 남긴다. 늦은 카드와 ask는 바로 반환한다.
                    if (card && q.get('ask') !== '1' && Date.now() - start <= RECEIPT_START_LIMIT_MS) {
                        const { ticker } = card;
                        const receipt = await withinDeadline(() => readGateReceipt(ticker), RECEIPT_BUDGET_MS).catch(() => undefined);
                        if (receipt) card.receipt = receipt;
                    }
                }
                etDate = view?.etDate;
            }
        } catch { /* 스위치·저장본 읽기 실패는 기본 화면 */ }
        return NextResponse.json({ card, etDate }, { headers: HEADERS });
    }
    const read = await Promise.race([
        readPicks(Date.now(), q.get('app') === '1' ? 'app' : 'public'),
        new Promise<null>((r) => setTimeout(() => r(null), READ_BUDGET_MS)),
    ]);
    if (!read) return NextResponse.json({ off: false, items: [], hasFinra: false, slow: true }, { headers: HEADERS });
    return NextResponse.json(buildView(read.doc, loc, read.off), { headers: HEADERS });
}
