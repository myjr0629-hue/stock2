'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useLocale, useTranslations } from 'next-intl';
import { Mail, Lock, Loader2, AlertCircle, User, Check } from 'lucide-react';
import Link from 'next/link';
import { safeNext, nextCookieString } from '@/lib/auth/safeNext';

/** 로그인 뒤 돌아갈 곳(?next=) — 같은 사이트 경로만. 예: 웹 결제 이어가기(/api/stripe/checkout?plan=…). 2026-09-30 */
function nextFromUrl(): string {
    if (typeof window === 'undefined') return '';
    return safeNext(new URLSearchParams(window.location.search).get('next'), '');
}
/** 구글·이메일 가입은 /auth/callback 을 거친다 — redirectTo 는 그대로 두고 돌아갈 곳은 짧은 쿠키로 넘긴다(safeNext.ts). */
function rememberNext(fallback: string) {
    try { document.cookie = nextCookieString(nextFromUrl() || fallback, window.location.protocol === 'https:'); } catch { /* 쿠키 불가 → 예전처럼 홈 */ }
}
export default function LoginPage() {
    const t = useTranslations('auth');
    const locale = useLocale();
    const tLegal = useTranslations('legal');
    const router = useRouter();
    const [isLogin, setIsLogin] = useState(true);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [agreeTerms, setAgreeTerms] = useState(false);
    const [agreeRisk, setAgreeRisk] = useState(false);
    const [agreeAge, setAgreeAge] = useState(false);
    const [agreeMarketing, setAgreeMarketing] = useState(false);

    const allRequired = agreeTerms && agreeRisk && agreeAge;
    const allAgreed = allRequired && agreeMarketing;

    const handleSelectAll = (checked: boolean) => {
        setAgreeTerms(checked);
        setAgreeRisk(checked);
        setAgreeAge(checked);
        setAgreeMarketing(checked);
    };

    const supabase = createClient();

    const handleGoogleLogin = async () => {
        setLoading(true);
        setError(null);

        rememberNext(`/${locale}`);
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/auth/callback`,
            },
        });

        if (error) {
            setError(error.message);
            setLoading(false);
        }
    };

    const handleEmailAuth = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        setMessage(null);

        if (isLogin) {
            const { error } = await supabase.auth.signInWithPassword({
                email,
                password,
            });

            if (error) {
                setError(error.message);
            } else {
                // next 가 결제 이어가기(API 경로)면 페이지 이동이 아니라 브라우저 이동이어야 서버 리다이렉트를 탄다
                const next = nextFromUrl();
                if (next.startsWith('/api/')) { window.location.assign(next); return; }
                router.push(next || '/');
                router.refresh();
            }
        } else {
            rememberNext(`/${locale}`); // 이메일 확인 링크 → /auth/callback 이 이어받는다(같은 브라우저·30분 안)
            const { error, data } = await supabase.auth.signUp({
                email,
                password,
                options: {
                    emailRedirectTo: `${window.location.origin}/auth/callback`,
                },
            });

            if (error) {
                setError(error.message);
            } else {
                // Save consent record for email signup users
                if (data.user) {
                    await supabase.from('user_consent').insert({
                        user_id: data.user.id,
                        terms_accepted_at: new Date().toISOString(),
                        marketing_agreed: agreeMarketing,
                        user_agent: navigator.userAgent,
                    }).then(({ error: consentErr }) => {
                        if (consentErr) console.error('Consent save error:', consentErr);
                    });
                }
                setMessage(t('checkEmail'));
            }
        }

        setLoading(false);
    };

    return (
        <div className="min-h-screen bg-[#0a0f1a] flex flex-col">
            {/* Header Navigation */}
            {/* Login Content */}
            <div className="flex-1 flex items-center justify-center p-4 relative overflow-hidden">
                {/* Background Effects */}
                <div className="absolute inset-0 overflow-hidden pointer-events-none">
                    <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-indigo-600/20 rounded-full blur-[120px]" />
                    <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-cyan-600/15 rounded-full blur-[120px]" />
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-purple-600/10 rounded-full blur-[150px]" />
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:60px_60px]" />
                </div>

                {/* Login Card */}
                <div className="w-full max-w-md relative z-10">
                    <div className="backdrop-blur-xl bg-white/[0.03] border border-white/10 rounded-2xl p-8 shadow-2xl shadow-black/50">
                        {/* Logo & Header */}
                        <div className="text-center mb-8">
                            <div className="inline-flex items-center justify-center gap-3 mb-4">
                                <img src="/signum-sg-vectorized.svg" alt="SIGNUM HQ" width="48" height="48" className="shrink-0" />
                            </div>
                            <h1 className="text-2xl font-black tracking-tight text-white mb-3">
                                SIGNUM<span className="text-cyan-400">HQ</span>
                            </h1>
                            <p className="text-sm text-white/80 font-light">
                                {t('subtitle')}
                            </p>
                        </div>

                        {/* Error Message */}
                        {error && (
                            <div className="mb-6 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center gap-3">
                                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
                                <p className="text-sm text-rose-300">{error}</p>
                            </div>
                        )}

                        {/* Success Message */}
                        {message && (
                            <div className="mb-6 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                                <p className="text-sm text-emerald-300">{message}</p>
                            </div>
                        )}

                        {/* Google OAuth Button */}
                        <button
                            onClick={handleGoogleLogin}
                            disabled={loading}
                            className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all duration-300 group disabled:opacity-50 disabled:cursor-not-allowed mb-6"
                        >
                            {loading ? (
                                <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                            ) : (
                                <>
                                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                                    </svg>
                                    <span className="text-sm font-medium text-slate-300 group-hover:text-white transition-colors">
                                        {t('continueWithGoogle')}
                                    </span>
                                </>
                            )}
                        </button>

                        {/* Divider */}
                        <div className="relative mb-6">
                            <div className="absolute inset-0 flex items-center">
                                <div className="w-full border-t border-white/10"></div>
                            </div>
                            <div className="relative flex justify-center text-xs">
                                <span className="px-3 bg-[#0a0f1a] text-slate-500 uppercase tracking-wider">
                                    {t('orContinueWith')}
                                </span>
                            </div>
                        </div>

                        {/* Email/Password Form */}
                        <form onSubmit={handleEmailAuth} className="space-y-4">
                            <div className="relative">
                                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                                <input
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder={t('email')}
                                    required
                                    className="w-full pl-11 pr-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-all"
                                />
                            </div>

                            <div className="relative">
                                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder={t('password')}
                                    required
                                    minLength={6}
                                    className="w-full pl-11 pr-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-all"
                                />
                            </div>

                            {/* Consent Checkboxes - Signup only */}
                            {!isLogin && (
                                <div className="space-y-3 py-2">
                                    {/* Select All */}
                                    <label className="flex items-center gap-3 cursor-pointer group pb-2 border-b border-white/[0.06]">
                                        <div className="relative">
                                            <input
                                                type="checkbox"
                                                checked={allAgreed}
                                                onChange={(e) => handleSelectAll(e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-5 h-5 rounded border border-white/20 bg-white/5 peer-checked:bg-cyan-500 peer-checked:border-cyan-500 transition-all flex items-center justify-center group-hover:border-white/40">
                                                {allAgreed && <Check className="w-3 h-3 text-white" />}
                                            </div>
                                        </div>
                                        <span className="text-sm font-semibold text-white">{tLegal('selectAll')}</span>
                                    </label>

                                    {/* 1. Terms & Privacy */}
                                    <label className="flex items-start gap-3 cursor-pointer group">
                                        <div className="relative mt-0.5">
                                            <input
                                                type="checkbox"
                                                checked={agreeTerms}
                                                onChange={(e) => setAgreeTerms(e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-5 h-5 rounded border border-white/20 bg-white/5 peer-checked:bg-cyan-500 peer-checked:border-cyan-500 transition-all flex items-center justify-center group-hover:border-white/40">
                                                {agreeTerms && <Check className="w-3 h-3 text-white" />}
                                            </div>
                                        </div>
                                        <span className="text-xs text-slate-300 leading-relaxed">
                                            <span className="text-amber-400 font-bold">{tLegal('required')}</span>{' '}
                                            <Link href="/terms" className="text-cyan-400 hover:underline">{tLegal('termsName')}</Link>
                                            {tLegal('andText')}
                                            <Link href="/privacy" className="text-cyan-400 hover:underline">{tLegal('privacyName')}</Link>
                                            {tLegal('agreeTermsPrivacy')}
                                        </span>
                                    </label>

                                    {/* 2. Financial Risk Disclaimer */}
                                    <label className="flex items-start gap-3 cursor-pointer group">
                                        <div className="relative mt-0.5">
                                            <input
                                                type="checkbox"
                                                checked={agreeRisk}
                                                onChange={(e) => setAgreeRisk(e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-5 h-5 rounded border border-white/20 bg-white/5 peer-checked:bg-cyan-500 peer-checked:border-cyan-500 transition-all flex items-center justify-center group-hover:border-white/40">
                                                {agreeRisk && <Check className="w-3 h-3 text-white" />}
                                            </div>
                                        </div>
                                        <span className="text-xs text-slate-300 leading-relaxed">
                                            <span className="text-amber-400 font-bold">{tLegal('required')}</span>{' '}
                                            <Link href="/terms#article-3" className="text-cyan-400 hover:underline">{tLegal('agreeRisk')}</Link>
                                            {tLegal('agreeRiskSuffix')}
                                        </span>
                                    </label>

                                    {/* 3. Age Verification */}
                                    <label className="flex items-start gap-3 cursor-pointer group">
                                        <div className="relative mt-0.5">
                                            <input
                                                type="checkbox"
                                                checked={agreeAge}
                                                onChange={(e) => setAgreeAge(e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-5 h-5 rounded border border-white/20 bg-white/5 peer-checked:bg-cyan-500 peer-checked:border-cyan-500 transition-all flex items-center justify-center group-hover:border-white/40">
                                                {agreeAge && <Check className="w-3 h-3 text-white" />}
                                            </div>
                                        </div>
                                        <span className="text-xs text-slate-300 leading-relaxed">
                                            <span className="text-amber-400 font-bold">{tLegal('required')}</span>{' '}
                                            {tLegal('agreeAge')}
                                        </span>
                                    </label>

                                    {/* 4. Marketing Consent (Optional) */}
                                    <label className="flex items-start gap-3 cursor-pointer group">
                                        <div className="relative mt-0.5">
                                            <input
                                                type="checkbox"
                                                checked={agreeMarketing}
                                                onChange={(e) => setAgreeMarketing(e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-5 h-5 rounded border border-white/20 bg-white/5 peer-checked:bg-cyan-500 peer-checked:border-cyan-500 transition-all flex items-center justify-center group-hover:border-white/40">
                                                {agreeMarketing && <Check className="w-3 h-3 text-white" />}
                                            </div>
                                        </div>
                                        <span className="text-xs text-slate-300 leading-relaxed">
                                            <span className="text-slate-500 font-bold">{tLegal('optional')}</span>{' '}
                                            {tLegal('consentMarketing')}
                                        </span>
                                    </label>
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={loading || (!isLogin && !allRequired)}
                                className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-cyan-500 hover:from-cyan-500 hover:to-cyan-400 text-white font-bold text-sm uppercase tracking-wider transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/25"
                            >
                                {loading ? (
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                ) : (
                                    <>
                                        <User className="w-4 h-4" />
                                        {isLogin ? t('signIn') : t('signUp')}
                                    </>
                                )}
                            </button>
                        </form>

                        {/* OAuth Disclaimer - Login mode */}
                        {isLogin && (
                            <div className="mt-6 pt-4 border-t border-white/[0.05] text-center">
                                <p className="text-[11px] text-slate-500 leading-relaxed">
                                    {tLegal('disclaimer')}
                                </p>
                                <p className="text-[11px] mt-1">
                                    <Link href="/terms" className="text-cyan-400/80 hover:text-cyan-400 hover:underline">
                                        {tLegal('termsLink')}
                                    </Link>
                                    <span className="text-slate-600 mx-2">|</span>
                                    <Link href="/privacy" className="text-cyan-400/80 hover:text-cyan-400 hover:underline">
                                        {tLegal('privacyLink')}
                                    </Link>
                                </p>
                            </div>
                        )}

                        {/* Toggle Login/Signup */}
                        <div className="mt-8 pt-6 border-t border-white/[0.05] text-center">
                            <p className="text-sm text-slate-500 mb-2">
                                {isLogin ? t('noAccount') : t('hasAccount')}
                            </p>
                            <button
                                onClick={() => {
                                    setIsLogin(!isLogin);
                                    handleSelectAll(false);
                                    setAgreeMarketing(false);
                                    setError(null);
                                    setMessage(null);
                                }}
                                className="text-sm font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                            >
                                {isLogin ? t('signUp') : t('signIn')} →
                            </button>
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="mt-6 text-center">
                        <Link
                            href="/"
                            className="text-xs text-slate-500 hover:text-slate-400 transition-colors"
                        >
                            ← {t('backToHome')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
