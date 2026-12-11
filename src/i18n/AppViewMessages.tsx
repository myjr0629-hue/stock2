'use client';

import { use } from 'react';
import { NextIntlClientProvider, useLocale, useMessages, type AbstractIntlMessages } from 'next-intl';
import { useSelectedLayoutSegment } from 'next/navigation';

const webMessages = new Map<string, Promise<AbstractIntlMessages>>();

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
            const request: Promise<AbstractIntlMessages> = import(`../messages/${locale}.json`).then(module => module.default);
            pending = request;
            webMessages.set(locale, request);
            request.catch(() => webMessages.delete(locale));
        }
        messages = use(pending);
    }
    return <NextIntlClientProvider locale={locale} messages={messages}>{children}</NextIntlClientProvider>;
}
