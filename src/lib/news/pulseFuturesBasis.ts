// 비교 단위는 기사 전체가 아니라 특정 선물 계약의 특정 등락률이다.
const CONTRACT = /(?:S\s*&\s*P\s*500|에스앤피\s*500|Nasdaq(?:[ -]?100)?|나스닥(?:\s*100)?|ナスダック(?:\s*100)?|Dow(?: Jones)?|다우|ダウ|Russell\s*2000|러셀\s*2000|ラッセル\s*2000|\b(?:ES|NQ|YM|RTY)\b)\s*(?:(?:index|지수|指数|種)\s*)?(?:futures?\b|선물|先物)/gi;
const FUTURES = /\bfutures\b|선물|先物/i;
const SETTLEMENT = /settlement|정산(?:가|가격)?|清算値|精算値|清算価格|決済値/i;
const SAME_AT_CLOSE = /(?:same (?:futures?(?: contract)?|contract)|futures? price)\s+(?:at|as of)\s+(?:the |previous |prior |[\d-]+ )*(?:cash(?: market)?|regular[ -]session) close|(?:현물장?|정규장)\s*(?:마감|종료)\s*(?:시점|당시|때)(?:의|에서)?\s*(?:(?:같은|동일)\s*)?선물(?:\s*가격)?|(?:現物(?:市場)?|通常取引|現物株式市場)(?:の)?(?:終了|引け)(?:時点|時)(?:の)?(?:同じ|同一(?:の)?)?先物(?:価格)?/i;
const SPOT_CLOSE = /(?:cash|spot)(?:[ -](?:stock|equity))?[ -]index(?:'s)? clos(?:e|ing (?:price|level))|(?:현물\s*(?:지수|시장)?|정규장)\s*종가|現物(?:指数|市場)?(?:の)?終値/i;
type Basis = 'same-at-close' | 'settlement' | 'spot-close' | '';
interface Observation { contract: string; pct: number | null; basis: Basis }

function contractId(name: string): string {
    if (/nasdaq|나스닥|ナスダック|^NQ/i.test(name)) return 'nq';
    if (/dow|다우|ダウ|^YM/i.test(name)) return 'ym';
    if (/russell|러셀|ラッセル|^RTY/i.test(name)) return 'rty';
    return 'es';
}

function basisOf(text: string): Basis {
    if (SETTLEMENT.test(text)) return 'settlement';
    if (SAME_AT_CLOSE.test(text)) return 'same-at-close';
    if (SPOT_CLOSE.test(text)) return 'spot-close';
    return '';
}

// 한 계약을 두 기준으로 인용할 수 있다. 다음 등락률이 나오는 절에서만 분리한다.
function comparisonClauses(span: string): string[] {
    if (span.indexOf('%') === span.lastIndexOf('%')) return [span];
    return span.split(/(?:\s+(?:but|and|while|whereas)\s+|[,、;]|(?:였고|였으며|했고|했으며|이고|이며)\s*)(?=[^,、;%]*%)/i);
}

function observations(text: string): Observation[] {
    const result: Observation[] = [];
    if (typeof text !== 'string' || !FUTURES.test(text)) return result;
    for (const sentence of text.normalize('NFKC').split(/(?:[.!?](?=\s|$)|[。！？\n])/)) {
        if (!FUTURES.test(sentence)) continue;
        const names = Array.from(sentence.matchAll(CONTRACT));
        const spans = names.length ? names.map((m, i) => ({
            contract: contractId(m[0]), text: sentence.slice(i ? m.index : 0, names[i + 1]?.index),
        })) : [{ contract: '', text: sentence }];
        for (const span of spans) {
            for (const clause of comparisonClauses(span.text)) {
                const basis = basisOf(clause);
                const percentages = Array.from(clause.matchAll(/(\d+(?:\.\d+)?)\s*%/g));
                for (const match of percentages) result.push({ contract: span.contract, pct: Number(match[1]), basis });
                if (!percentages.length && basis) result.push({ contract: span.contract, pct: null, basis });
            }
        }
    }
    return result;
}

/** 요약끼리, 해석끼리 비교한다. 세 번 똑같이 잘못 번역해도 원문·시장 사실로 검출한다.
 *  ★12/4 운영 120건 재생: 기준을 «안 쓴» 언어(예: «현금장 종가»·«versus the cash close» 처럼 정규식이 못 읽는 표현)를 충돌로 보면
 *   같은 뜻 3언어도 탈락(11개 중 1개 오탐). → 같은 계약·같은 등락률에서 «명시된 기준끼리» 다를 때만, 그리고 명시된 기준이 원문·시장 사실과 다를 때만 실패. */
export function futuresBasisMatches(fields: string[], article: string, marketFacts: readonly string[]): boolean {
    const rows = fields.map(observations);
    if (rows.every(list => !list.length)) return true;
    // 계약·등락률 짝은 언어끼리 같아야 한다(한 언어만 다른 계약으로 바꾼 번역 차단). 계약 이름을 못 읽은 행은 비교에서 뺀다.
    const pairs = rows.map(list => list.filter(r => r.contract && r.pct !== null).map(r => `${r.contract}:${r.pct}`).sort().join('|'));
    const named = pairs.filter(Boolean);
    if (named.some(sig => sig !== named[0])) return false;
    const explicit = rows.flat().filter(r => r.basis);
    for (const a of explicit) {
        if (explicit.some(b => b.contract === a.contract && b.pct === a.pct && b.basis !== a.basis)) return false;
    }
    const reported = observations(article);
    const market = marketFacts.flatMap(observations);
    return explicit.every(row => {
        const matches = (s: Observation) => s.basis && s.pct === row.pct && s.contract === row.contract;
        const direct = reported.filter(matches);
        const references = direct.length ? direct : market.filter(matches);
        return !references.length || references.some(s => s.basis === row.basis);
    });
}

type Translations = { summaryEN: string; summaryKR: string; summaryJP: string; analysisEN: string; analysisKR: string; analysisJP: string };

/** 저장본에서 영어가 같은 계약의 현물장 마감 가격을 명시하고 한·일에 같은 계약·수치가 하나씩 있을 때만 해당 기준 절을 교정한다. */
export function repairStoredFuturesBasis<T extends Translations>(item: T): T {
    let out = item;
    for (const field of ['summary', 'analysis'] as const) {
        const en = observations(item[`${field}EN`] || '');
        if (en.length !== 1 || en[0].pct === null || !en[0].contract || en[0].basis !== 'same-at-close') continue;
        const ko = item[`${field}KR`] || '', ja = item[`${field}JP`] || '';
        const sameObservation = (text: string) => {
            const rows = observations(text);
            return rows.length === 1 && rows[0].contract === en[0].contract && rows[0].pct === en[0].pct
                && rows[0].basis !== 'settlement' && (text.match(/[%％]/g) || []).length === 1;
        };
        if (!sameObservation(ko) || !sameObservation(ja)) continue;
        if (!SAME_AT_CLOSE.test(ko) && !/정규장\s*종가\s*대비/.test(ko)) continue;
        // 별도 문장·다른 지표의 종가에는 손대지 않는다. 감사에서 확인한 기준+등락률 구문만.
        const pct = String(en[0].pct).replace('.', '\\.');
        const kr = ko.replace(new RegExp('(정규장)\\s*종가\\s*대비(?=\\s*[-+−]?' + pct + '%)'), '$1 마감 시점의 같은 선물 가격 대비');
        const jp = ja.replace(new RegExp('現物(?:指数)?(?:の)?終値比(?=\\s*[-+−]?' + pct + '%)'), '通常取引終了時の同じ先物価格比');
        if (kr !== ko || jp !== ja) out = { ...out, [`${field}KR`]: kr, [`${field}JP`]: jp };
    }
    return out;
}
