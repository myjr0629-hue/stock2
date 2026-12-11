'use client';

import { useEffect, useState } from 'react';
import { useTier } from '@/contexts/TierContext';

export function useHardGateTier() {
  const { loadingAuthClient, loading, isLoggedIn, tier } = useTier();
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (loadingAuthClient || !loading) {
      setTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), 2000);
    return () => clearTimeout(timer);
  }, [loading, loadingAuthClient]);

  if (!loading && isLoggedIn && (tier === 'pro' || tier === 'elite')) return 'entitled';
  // RC 판정은 병행한다. 프로필이 늦으면 준비된 유료 화면의 노출만 잠시 기다린다.
  return loading && !timedOut ? 'loading' : 'revenuecat';
}
