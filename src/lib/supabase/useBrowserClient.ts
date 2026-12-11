'use client';

import { useEffect, useState } from 'react';
import type { createClient } from './client';

// The auth guards begin checking on mount. Loading the SDK must not block shell hydration.
export function useBrowserClient() {
    const [client, setClient] = useState<ReturnType<typeof createClient> | null>(null);
    const [error, setError] = useState<Error | null>(null);
    useEffect(() => {
        let active = true;
        import('./client').then(({ createClient }) => {
            if (active) setClient(createClient());
        }).catch(cause => {
            if (active) setError(cause);
        });
        return () => { active = false; };
    }, []);
    if (error) throw error;
    return client;
}
