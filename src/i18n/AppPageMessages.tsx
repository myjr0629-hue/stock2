import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { getMessages } from 'next-intl/server';

export function appGuardMessages(all: AbstractIntlMessages) {
    return { legal: all.legal, settings: all.settings };
}

// Page-specific dictionaries travel with the route's server payload, including on a push tap.
export async function AppPageMessages({ namespaces, children }: {
    namespaces: string[];
    children: React.ReactNode;
}) {
    const all = await getMessages();
    const messages = Object.fromEntries(namespaces.map(name => [name, all[name]]));
    return <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>;
}
