import { AppPageMessages } from '@/i18n/AppPageMessages';

export default function Layout({ children }: { children: React.ReactNode }) {
    return <AppPageMessages namespaces={['common', 'dashboard', 'indicators', 'footer']}>{children}</AppPageMessages>;
}
