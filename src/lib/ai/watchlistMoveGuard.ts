import { isTrustedNewsHost, newsNamesFor } from '@/lib/news/company';
import { repairJaInsight } from './watchlistDepth';
import { eventNumbersGrounded } from './todayPicksEvent';
import { lineLocaleReasons } from './watchlistLine';
import { hasMalformedGrouping, amountsOk, sourceAmounts, translatedAmounts } from './amountGuard';
import { etWallTimeToMs } from '@/lib/marketSession';
import { inWindow, isCompanyTitle, moveDirection, whyMove, type MoveArticle, type MoveFacts } from './watchlistMove';

const publisherAliases: Record<string, string> = {
    yahoofinance: 'finance.yahoo.com', financialtimes: 'ft.com', thewallstreetjournal: 'wsj.com',
    investorsbusinessdaily: 'investors.com', themotleyfool: 'fool.com', '247wallst': '247wallst.com',
    associatedpress: 'apnews.com', kalkinemedia: 'kalkine.com', '247wallstreet': '247wallst.com',
};

export function publisher(a: MoveArticle) {
    const source = (a.host || a.source).toLowerCase().trim().replace(/^www\./, '');
    const label = source.replace(/[^\p{L}\d]/gu, '');
    const host = source.includes('.') && !/\s/.test(source);
    const domain = host ? source : Object.hasOwn(publisherAliases, label) ? publisherAliases[label] : label + '.com';
    const name = domain.replace(/\.(com|org|net|co\.uk|co\.kr|io|news)$/i, '').split('.').pop()!;
    return { name, trusted: isTrustedNewsHost(domain) };
}

// A second publisher must corroborate more than the ticker and direction.
// The reviewer then checks actual event identity and attribution, including
// distinct transactions involving the very same companies.
// 매체마다 같은 일을 다른 낱말로 쓴다(12/30 «Google Gemini code theft» = «Alphabet Gemini intrusion»).
const SAME: [RegExp, string][] = [[/^google$/, 'alphabet'], [/^cyber$/, 'cybersecurity'], [/^(?:theft|stolen|steal|hack(?:er|ed|ing)?|breach(?:e|ed)?|intrusion)$/, 'breach']];
const canonical = (w: string) => SAME.find(([re]) => re.test(w))?.[1] ?? w;
function eventWords(title: string, ticker: string) {
    const omit = [ticker, ...newsNamesFor(ticker).titleNames].join(' ').toLowerCase().split(/\s+/);
    const generic = /^(?:stock|share|price|today|trading|market|after|following|over|amid|with|from|this|that|nasdaq|nyse|rise|rose|fall|fell|climb|gain|jump|soar|rallie|slide|drop|higher|lower|surge|percent|news|deal|report|company|holding)$/;
    return new Set((title.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter(w => !omit.includes(w))
        .map(w => w.replace(/s$/, '')).filter(w => !generic.test(w)).map(canonical));
}
function sourceFailure(cited: MoveArticle[], t: string) {
    const primary = publisher(cited[0]);
    const words = eventWords(cited[0].title, t);
    const others = cited.slice(1);
    if (!primary.trusted && (!primary.name || !others.some(a => {
        const { name } = publisher(a);
        return name && name !== primary.name && a.title.toLowerCase() !== cited[0].title.toLowerCase();
    }))) return 'publisher';
    if (others.some(a => ![...eventWords(a.title, t)].some(w => words.has(w)))) return 'unrelated-citation';
    return null;
}

// Titles the market had before the previous close, those sharing the rarest event words first.
// The reviewer compares the event with them.
export function relatedEarlier(lead: MoveArticle, earlier: MoveArticle[], ticker: string, limit = 5) {
    const words = eventWords(lead.title, ticker), seen = new Map<string, number>();
    const titles = [...new Map(earlier.map(a => [a.title.toLowerCase().trim(), a])).values()];
    const shared = titles.map(a => [...eventWords(a.title, ticker)].filter(w => words.has(w)));
    for (const w of shared.flat()) seen.set(w, (seen.get(w) ?? 0) + 1);
    return titles.map((a, i) => ({ a, n: shared[i].length, score: shared[i].reduce((sum, w) => sum + 1 / seen.get(w)!, shared[i].length) }))
        .filter(x => x.n >= 2).sort((x, y) => y.score - x.score || Date.parse(x.a.publishedAt) - Date.parse(y.a.publishedAt))
        .slice(0, limit).map(x => x.a);
}
// The same report again: every event word and number of the title already stood in one earlier title.
// A changed verb or figure may be a new stage of the story, so anything less than that is left to the reviewer.
const figures = (title: string): string[] => title.match(/\d+(?:[.,]\d+)*/g) ?? [];
export function alreadyReported(a: MoveArticle, earlier: MoveArticle[], ticker: string) {
    if (typeof a?.title !== 'string') return false;   // malformed rows are rejected where the facts are built
    const words = [...eventWords(a.title, ticker)];
    return words.length >= 4 && earlier.some(b => {
        const seen = eventWords(b.title, ticker), known = figures(b.title);
        return words.every(w => seen.has(w)) && figures(a.title).every(n => known.includes(n));
    });
}

const strong = /급등|급락|폭등|폭락|가파르|가파른|큰\s*폭|크게\s*(?:올|오르|내|떨|상승|하락)|치솟|곤두박질|急騰|急落|暴騰|暴落|急伸|大幅|大きく|急上昇|急降下|\b(?:(?:soar|jump|skyrocket|plummet|crash|slump)(?:s|ed|ing)?|(?:surg|plung|tumbl)(?:es?|ed|ing)|sharply|steeply|dramatically)\b/i;
const results = /\b(?:earnings|eps|quarterly results|results|profit[s]?|quarter|q[1-4](?:fy\d+)?|revenue (?:beat|miss)\w*)\b|실적|순이익|영업이익|決算|業績発表|四半期|純利益/i;
const banned = /감마|콜\s*월|풋\s*월|맥스페인|매수|매도|사세요|파세요|사야|팔아야|사십시오|파십시오|전망|예측|것으로\s*보|ガンマ|コールウォール|プットウォール|買って|売って|買[いう](?:時|べき|推奨|なさい)|売[りる](?:時|べき|推奨|なさい)|見通し|予測|でしょう|\b(?:gamma|(?:call|put)[ -]?wall|max pain|forecast\w*|outlook|predict\w*|will|likely to|expected to|should|recommend\w*|sell|buy)\b/i;
// A localized multiplier can change the digits. Allow only a single, exactly
// equal dollar amount or share count in all three sentences and the lead title.
function sameQuantity(line: MoveLine, title: string) {
    const [en, ko, ja] = [line.en, line.ko, line.ja].map(s => s.normalize('NFKC'));
    if (![en, ko, ja].every(s => s.match(/\d+(?:,\d{3})*(?:\.\d+)?/g)?.length === 1)) return false;
    // «$50,000» 처럼 단위 없이 쓴 달러도 «5만 달러·5万ドル» 과 같은 값이면 같은 숫자다(12/31 MSTR 이유가 이것 때문에 버려졌다)
    const amount = /(?<![\w.,$+\-−])(?:\$\d{1,3}(?:,\d{3})+(?![\d.,]*\d|\s*(?:thousand|million|billion|trillion))|\$\d+(?:\.\d{1,6})? (?:million|billion|trillion)|\d+(?:\.\d{1,6})? (?:million|billion) shares)\b/gi;
    const token = en.match(amount)?.[0].toLowerCase();
    if (!token || !title.normalize('NFKC').match(amount)?.some(s => s.toLowerCase() === token)) return false;
    const dollars = token.startsWith('$');
    if (!(dollars ? /(?<![\d.,$+\-−])\d+[만억조]\s*달러/ : /(?<![\d.,$+\-−])\d+[만억조]\s*주/).test(ko)
        || !(dollars ? /(?<![\d.,$+\-−])\d+[万億兆]ドル/ : /(?<![\d.,$+\-−])\d+[万億兆]株/).test(ja)) return false;
    const [value] = /^\$[\d,]+$/.test(token) ? [Number(token.replace(/[$,]/g, ''))] : sourceAmounts(token);
    return Number.isSafeInteger(value) && value > 0 && translatedAmounts(ko, 'ko')[0] === value && translatedAmounts(ja, 'ja')[0] === value;
}

// Each of these full index names has a unique number. Remove the name on
// both sides so its digits cannot also substantiate a price or a count.
const indexName = /(?<!\w)(?:S&P\s*(?:500|(?:MidCap|미드캡|ミッドキャップ)\s*400|(?:SmallCap|스몰캡|スモールキャップ)\s*600)|(?:Nasdaq|나스닥|ナスダック)[ ‐‑-]?100|(?:Russell|러셀|ラッセル)\s*[123]000)(?!\w|[.,]\d|\s*(?:%|percent|thousand|million|billion|trillion|dollars?|달러|퍼센트|ドル|パーセント))/gi;
// «코로나19»·COVID-19 는 병 이름이다 — 19 는 지어낸 숫자가 아니다. 제목에 없는 사실인지는 검토가 따로 본다
const covid = /(?:코로나\s*|COVID-?|新型コロナ|コロナ)19(?!\d)/gi;
function grounded(line: MoveLine, title: string, sentences: string) {
    title = title.replace(covid, 'covid'); sentences = sentences.replace(covid, 'covid');
    line = { ...line, en: line.en.replace(covid, 'covid'), ko: line.ko.replace(covid, 'covid'), ja: line.ja.replace(covid, 'covid') };
    const numbers = (s: string) => (s.normalize('NFKC').match(/\d+(?:,\d{3})*(?:\.\d+)?%?/g) ?? []).map(n => n.replace(/,/g, ''));
    const indices = (s: string) => (s.match(indexName) ?? []).map(name => name.replace(/\D/g, ''));
    title = title.normalize('NFKC');
    const cited = indices(title);
    if (indices(sentences).some(n => !cited.includes(n))) return false;
    title = title.replace(indexName, 'index');
    sentences = sentences.replace(indexName, 'index');
    const allowed = new Set(numbers(title));
    return !hasMalformedGrouping(sentences) && (numbers(sentences).every(n => allowed.has(n)) || sameQuantity(line, title))
        && eventNumbersGrounded(line.en.normalize('NFKC').replace(indexName, 'index'), title)
        && amountsOk(title, line.ko, 'ko') && amountsOk(title, line.ja, 'ja');
}

// 글을 쓴 뒤 등락 폭이 작아질 수 있어 알림에서도 현재 수치로 다시 검사한다.
export function moveLanguageFits(text: string, change: number): boolean {
    const s = text.normalize('NFKC');
    return !(Math.abs(change) < 5 && strong.test(s)) && !banned.test(s.replace(/\b(?:deal|agreement) to buy\b/gi, 'acquisition'));
}

export interface MoveLine { cause: 'company' | 'sector'; evidence: number[]; en: string; ko: string; ja: string }
export type MoveCheck = { cited: MoveArticle[] } & ({ ok: false; reason: string } | { ok: true; line: MoveLine });

// The writer sometimes adds a second sentence with a side detail. When both translations have exactly
// two, keep the first in each and drop the matching trailing clause in English. The audit still follows.
function firstSentence(v: { en: string; ko: string; ja: string }) {
    const ko = v.ko.match(/^([^.!?]*습니다\.)\s+[^.!?]+니다\.$/), ja = v.ja.match(/^([^。]+。)[^。]+。$/);
    if (!ko || !ja) return;
    v.ko = ko[1]; v.ja = ja[1];
    v.en = v.en.replace(/^(.+?[a-z\d]\.)\s+[A-Z][^.]*\.$/, '$1').replace(/, (?:which|with|and|[a-z]+ing) [^,.]+\.$/, '.');
}

// 회사·제품 이름은 번역하지 않는다. 영어 문장 가운데의 대문자 낱말을 이름으로 보고 빼야 «SpaceX… Anthropic… Claude… Grok»이 외국어 글로 오인되지 않는다.
const withoutNames = (s: string, en: string) => {
    const names = [en.split(/\s/)[0], ...(en.match(/(?<=\S\s)[A-Z][\w-]*/g) ?? [])].map(n => n.replace(/['’]s$|[^\w-]+$/g, '')).filter(n => n.length > 1);
    return s.replace(/[A-Za-z][\w-]*/g, w => names.includes(w) ? '' : w);
};

// 검증되지 않은 매체 하나만 인용했을 때, 다른 매체가 같은 종목의 같은 방향 움직임을 같은 사건으로 쓴 제목을 확인 기사로 붙인다.
function corroborate(lead: MoveArticle, f: MoveFacts, cause: 'company' | 'sector') {
    const words = eventWords(lead.title, f.ticker), name = publisher(lead).name;
    return f.articles.findIndex(a => a !== lead && inWindow(a, f) && publisher(a).name && publisher(a).name !== name
        && a.title.toLowerCase() !== lead.title.toLowerCase() && !results.test(a.title)
        && (cause !== 'company' || isCompanyTitle(f.ticker, a.title)) && moveDirection(f.ticker, a.title, f.change, cause, f.date)
        && [...eventWords(a.title, f.ticker)].filter(w => words.has(w)).length >= 2);
}

// "Nvidia rose after Chipmaker Scores Crucial Court Victory": the headline's clause pasted in with its capitals.
const pasted = (en: string, title: string) =>
    [...title.matchAll(/\b(?:[Aa]s|[Aa]fter|[Oo]n|[Aa]mid|[Ff]ollowing) ((?:[A-Z][\w'’-]* ){3}[A-Z][\w'’-]*)/g)].some(m => en.includes(m[1]));

// A stock that moved 7% while its group moved 1% did not move with the group. Quantum names are measured
// against broad tech, which says nothing about their own group.
export const groupExplains = (f: MoveFacts, title: string) =>
    !f.sector || Math.abs(f.change) < 5 || Math.abs(f.change) <= 4 * Math.abs(f.sector.change) || /\bquantum\b/i.test(title);

export function checkMove(raw: string, f: MoveFacts): MoveCheck {
    const cited: MoveArticle[] = [];
    const fail = (reason: string): MoveCheck => ({ ok: false, reason, cited });
    let v;
    try { v = JSON.parse(raw); } catch { return fail('writer-json'); }
    if (!v || Object.keys(v).sort().join() !== 'cause,en,evidence,ja,ko' || !Array.isArray(v.evidence)
        || ![v.ko, v.en, v.ja].every(x => typeof x === 'string')) return fail('writer-schema');
    if (v.cause === 'none') return fail(!v.evidence.length && !v.ko && !v.en && !v.ja ? 'writer-none' : 'writer-schema');
    if (!['company', 'sector'].includes(v.cause) || !v.evidence.length || new Set(v.evidence).size !== v.evidence.length) return fail('evidence');
    for (const k of ['en', 'ko', 'ja']) v[k] = v[k].trim();
    firstSentence(v);
    for (const n of v.evidence) {
        if (!Number.isInteger(n) || n < 1 || n > 40 || !f.articles[n - 1]) return fail('evidence');
        cited.push(f.articles[n - 1]);
    }
    if (!cited.every(a => inWindow(a, f))) return fail('time');
    // The writer may list the confirming report first or call a group-wide event a company one.
    // Anchor on the first citation that itself states the move, and label the cause by that sentence.
    const causeOf = (a: MoveArticle) => ([v.cause, v.cause === 'company' ? 'sector' : 'company'] as const).find(c =>
        (c !== 'company' || isCompanyTitle(f.ticker, a.title)) && moveDirection(f.ticker, a.title, f.change, c, f.date));
    const lead = cited.findIndex(a => causeOf(a));
    if (lead > 0) { cited.unshift(...cited.splice(lead, 1)); v.evidence.unshift(...v.evidence.splice(lead, 1)); }
    if (lead >= 0) v.cause = causeOf(cited[0]);
    if (lead >= 0 && cited.length === 1 && !publisher(cited[0]).trusted) {
        const i = corroborate(cited[0], f, v.cause);
        if (i >= 0) { cited.push(f.articles[i]); v.evidence.push(i + 1); }
    }
    // A trusted lead stands on its own, so an unrelated second citation is dropped rather than failing the line.
    if (cited.length > 1 && publisher(cited[0]).trusted && sourceFailure(cited, f.ticker) === 'unrelated-citation') { cited.length = 1; v.evidence.length = 1; }
    const anchor = cited[0];
    const { title } = anchor;
    const line: MoveLine = { cause: v.cause, evidence: v.evidence, en: v.en.trim(), ko: v.ko.trim(), ja: repairJaInsight(v.ja.trim()) };
    const sentences = [line.en, line.ko, line.ja].join('\n').normalize('NFKC');
    if (Math.abs(f.change) < 5 && strong.test(sentences)) return fail('magnitude');
    if (cited.some((a, i) => results.test(a.title + (i ? '' : '\n' + sentences)) &&
        (f.releaseAt == null || f.releaseAt > Date.parse(a.publishedAt)))) return fail('earnings');
    if ((v.cause === 'company' && !isCompanyTitle(f.ticker, title)) || !moveDirection(f.ticker, title, f.change, v.cause, f.date)) return fail('subject-direction');
    if (v.cause === 'sector' && !groupExplains(f, title)) return fail('sector-gap');
    if (pasted(line.en, title)) return fail('style');
    if (!grounded(line, title, sentences)) return fail('number');
    // The stock's own move goes stale even when a headline gives it: the sentence outlives the number.
    for (const [, n] of sentences.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent|퍼센트|パーセント)/gi)) {
        if (Math.abs(Number(n) - Math.abs(f.change)) <= 1.5) return fail('number');
    }
    // A coordinated party list must not borrow names from another headline.
    const parties = line.en.match(/\b[A-Z][\w.-]*(?: [A-Z][\w.-]*)*(?:, | and | & )[A-Z][\w.-]*/g) ?? [];
    if (cited.length > 1 && parties.some(pair => pair.split(/, | and | & /).some(name =>
        !title.toLowerCase().includes(name.replace(/\.$/, '').toLowerCase())))) return fail('mixed-parties');
    // "Rose despite a target cut" names an event but not a cause.
    if (/\b(?:despite|although|even (?:as|though)|in spite of)\b/i.test(line.en)) return fail('no-cause');
    const sourceReason = sourceFailure(cited, f.ticker);
    if (sourceReason) return fail(sourceReason);
    if (banned.test(sentences.replace(/\b(?:deal|agreement) to buy\b/gi, 'acquisition').replace(/재매도/g, '재판매'))) return fail('language-policy');
    if ([...line.en].length < 40 || line.ko.length < 10 || line.ja.length < 10 ||
        (['en','ko','ja'] as const).some(k => [...line[k]].length > (k === 'en' ? 170 : 130) || /[\r\n<>]|https?:/i.test(line[k]) || lineLocaleReasons(k === 'en' ? line.en : withoutNames(line[k], line.en), k).length)
        || /\p{Script=Han}/u.test(line.ko) || !/습니다\.$/.test(line.ko) || !/(?:です|ます|ました|でした)。$/.test(line.ja)
        || !line.en.endsWith('.') || /[.!?]\s+[A-Z]/.test(line.en.replace(/\b(?:[A-Z]\.){2,}/g, '')) || /。.+。/.test(line.ja) || /[.!?]\s+[A-Z가-힣]/.test(line.ko)) return fail('style');
    return { ok: true, line, cited };
}

/**
 * [2026-12-30] 전날 처음 나온 소식이라도, 그날 정규장 중에 서로 다른 언론사 둘이 «이 종목이 오늘 그 일로 움직였다»고 쓰면 그날의 이유다
 * (12/29 MU −4.54%: CXMT 블랙리스트 제외는 12/28 보도, 이튿날 두 곳이 하락 이유로 지목했는데 버려졌다).
 * 검토가 fresh 하나만 거절했을 때만 쓴다. 옛 재료의 재탕 한 건으로는 통과하지 못한다.
 */
export function restatedInSession(cited: MoveArticle[], f: MoveFacts, cause: 'company' | 'sector'): boolean {
    if (f.session === 'pre' || Math.abs(f.change) < 2 || !cited.length) return false;
    const open = etWallTimeToMs(f.date, 570);
    // A new Why candidate must not overturn a freshness rejection.
    // 글쓴이가 하나만 인용해도, 같은 사건을 이유로 쓴 그날의 다른 기사까지 센다. 그중 하나는 검증된 매체여야 한다.
    const words = eventWords(cited[0].title, f.ticker);
    const same = [...new Set([...cited, ...(f.articles ?? [])])].filter(a => cited.includes(a) || inWindow(a, f) && [...eventWords(a.title, f.ticker)].filter(w => words.has(w)).length >= 2)
        .filter(a => Date.parse(a.publishedAt) >= open && !whyMove(a.title)
            && (cause !== 'company' || isCompanyTitle(f.ticker, a.title)) && moveDirection(f.ticker, a.title, f.change, cause, f.date)).map(publisher);
    return same.some(p => p.trusted) && new Set(same.map(p => p.name).filter(Boolean)).size >= 2;
}

const reviewFields = ['supported', 'one_event', 'today', 'fresh', 'direction_ok', 'same_meaning', 'ko_natural', 'ja_natural'];
export function reviewFailure(raw: string) {
    let v;
    try { v = JSON.parse(raw); } catch { return 'review-json'; }
    if (!v || Object.keys(v).length !== reviewFields.length + 1 || typeof v.reason !== 'string'
        || reviewFields.some(k => typeof v[k] !== 'boolean')) return 'review-schema';
    const failed = reviewFields.filter(k => !v[k]);
    return failed.length ? 'review-' + failed.join(',') : null;
}
