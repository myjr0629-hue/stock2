'use client';

import { openAppleSubscriptions, openExternalUrl } from '@/lib/native/capacitorBridge';
import type { TrialStore } from '@/lib/app/trialConsent';

/** Extracted from settings. iOS opens the App Store app's subscriptions screen (not the in-app browser). */
export async function openSubscriptionManagement(store?: TrialStore, productId?: string): Promise<void> {
  const isIOS = store ? store === 'APP_STORE'
    : typeof document !== 'undefined' && document.documentElement.classList.contains('native-ios');
  if (isIOS) { await openAppleSubscriptions(); return; }
  const target = productId ? `?${new URLSearchParams({ sku: productId, package: 'com.signumhq.app' })}` : '';
  await openExternalUrl('https://play.google.com/store/account/subscriptions' + target);
}
