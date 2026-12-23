type Locale = 'ko' | 'en' | 'ja';

// Keep the original per-language rendering for validators and single-language recovery.
// Align substitutions by template position, never by searching inside news or other data.
export function promptParts(strings: TemplateStringsArray, ...values: unknown[]) {
    return { strings, values: values.map(String) };
}

export const SHARED_INSTRUCTIONS = 'Apply the shared instructions to each JSON value. Inside ⟦ ⟧ use only the alternative labeled with that language. Never print the labels or delimiters.';

export function renderGuardianPrompt(locale: Locale | 'multi', build: (l: Locale) => ReturnType<typeof promptParts>): string {
    const { strings, values } = build(locale === 'multi' ? 'ko' : locale);
    if (locale !== 'multi') return String.raw({ raw: strings }, ...values);
    const en = build('en').values, ja = build('ja').values;
    const merged = values.map((ko, i) => ko === en[i] && ko === ja[i]
        ? ko : `⟦ko: ${ko} | en: ${en[i]} | ja: ${ja[i]}⟧`);
    return SHARED_INSTRUCTIONS + '\n'
        + String.raw({ raw: strings }, ...merged);
}
