import { StoreBadge } from '@/components/common/StoreBadge';
import { appleStoreUrl, playUrlWithReferrer } from '@/lib/marketing/storeRedirect';
import { APPS, APPLE_URL, PLAY_URL, type Loc } from '@/lib/seo/apps';

const labels = {
  ko: ['App Store에서 앱 받기', 'Google Play에서 앱 받기'],
  en: ['Get the app on the App Store', 'Get the app on Google Play'],
  ja: ['App Storeでアプリを入手', 'Google Playでアプリを入手'],
};

export function SeoStoreLinks({ locale }: { locale: Loc }) {
  const tag = `seo_${locale}`;
  const ios = APPLE_URL(APPS.signum.appleId);
  const campaign = new URL(appleStoreUrl(ios, tag));
  campaign.searchParams.set('ct', tag);
  const android = playUrlWithReferrer(PLAY_URL(APPS.signum.androidPackage), tag);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <a href={campaign.href} aria-label={labels[locale][0]}><StoreBadge kind="ios" compact /></a>
      <a href={android} aria-label={labels[locale][1]}><StoreBadge kind="android" compact /></a>
    </div>
  );
}
