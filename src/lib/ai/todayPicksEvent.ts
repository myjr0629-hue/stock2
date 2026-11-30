// Compare complete quantities. A date can supply its month/day, but its digits
// cannot become a reading, a percentage, a count, or a different date.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const unitKinds: Record<string, string> = { 월: 'month', 月: 'month', 일: 'day', 日: 'day', 년: 'year', 年: 'year',
    thousand: 'k', million: 'm', billion: 'b', trillion: 't' };
const enMonth = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b)?/gi;

function tokens(input: string, fromFacts = false): Set<string> {
    const text = input.normalize('NFKC').replace(/−/g, '-')
        .replace(enMonth, (_, m: string, d?: string) => {
            const month = MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
            return d ? `${month}/${d}` : `${month}月`;
        })
        .replace(/(\d+)\s*(?:시|時)\s*(\d+)\s*(?:분|分)/g, (_, h, m) => `${h}:${m.padStart(2, '0')}`)
        .replace(/[+]\/[-]/g, '±')
        .replace(/(\d{4})\s*[년年]\s*(?=\d)/g, '$1-')
        .replace(/(\d+)\s*[월月]\s*(\d+)\s*[일日]/g, '$1/$2');
    const values = new Set<string>();
    const re = /(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})(?!\d)|(\d+):(\d{2})|([±+-]?)(\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)\s*(%|[KMBT]\b|thousand\b|million\b|billion\b|trillion\b|percentage points?\b|basis points?\b|bp[s]?\b|월|月|일|日|년|年)?/gi;
    for (const m of text.matchAll(re)) {
        const [, year, month, day, hour, minute, sign, raw, unit] = m;
        if (month) {
            const date = `${+month}/${+day}`;
            values.add(year ? `${year}-${date}` : date);
            if (fromFacts) {
                values.add(date);
                values.add(`month:${+month}`);
                values.add(`day:${+day}`);
                if (year) values.add(`year:${year}`);
            }
        } else if (hour) {
            values.add(`time:${+hour}:${minute}`);
        } else {
            const suffix = unit?.toLowerCase() ?? 'value';
            const kind = unitKinds[suffix] ?? suffix;
            const [whole, decimal = ''] = raw.replace(/,/g, '').split('.');
            const fraction = decimal.replace(/0+$/, '');
            const n = (whole.replace(/^0+/, '') || '0') + (fraction ? '.' + fraction : '');
            const value = sign === '+' ? String(n) : sign + n;
            values.add(`${kind}:${value}`);
            if (fromFacts && sign === '±') values.add(`${kind}:${n}`);
        }
    }
    return values;
}

export function eventNumbersGrounded(line: string, facts: string): boolean {
    const allowed = tokens(facts, true);
    return [...tokens(line)].every(value => allowed.has(value));
}

// Only names for an externally supplied consensus are observations. Keep the
// surrounding sentence intact so advice or an outcome claim still fails.
export function consensusWording(line: string): string {
    return line.normalize('NFKC')
        .replace(/(?:시장\s*)?(?:예상치|전망치)/g, '합의치')
        .replace(/(?:市場(?:の)?)?予想値|市場予想/g, 'コンセンサス')
        .replace(/\b(?:market|consensus)\s+(?:forecast|estimate|expectation)s?\b/gi, 'consensus');
}
