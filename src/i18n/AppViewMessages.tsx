'use client';

import { use } from 'react';
import { NextIntlClientProvider, useLocale, useMessages, type AbstractIntlMessages } from 'next-intl';
import { useSelectedLayoutSegment } from 'next/navigation';

const webMessages = new Map<string, Promise<AbstractIntlMessages | null>>();

// The locale layout survives soft navigation from the app into the website.
// Restore its dictionary before rendering a web page on that transition.
export function AppViewMessages({ children }: { children: React.ReactNode }) {
    const locale = useLocale();
    const appMessages = useMessages();
    const segment = useSelectedLayoutSegment();
    let messages = appMessages;
    if (segment !== 'app-view') {
        let pending = webMessages.get(locale);
        if (!pending) {
            // A failed chunk load must not take the page down: render with the app dictionary
            // this time and retry on the next transition.
            const request: Promise<AbstractIntlMessages | null> = import(`../messages/${locale}.json`)
                .then(module => module.default as AbstractIntlMessages)
                .catch(() => { webMessages.delete(locale); return null; });
            pending = request;
            webMessages.set(locale, request);
        }
        messages = use(pending) ?? appMessages;
    }
    return <NextIntlClientProvider locale={locale} messages={messages}>{children}</NextIntlClientProvider>;
}
