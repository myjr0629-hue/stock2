"use client";

/**
 * TierContext — 전역 유저 등급(tier) 제공
 * 
 * 작동 방식:
 * 1. Supabase Auth에서 현재 유저를 확인
 * 2. Admin 이메일이면 → 강제 elite
 * 3. user_profiles 테이블에서 tier 컬럼 조회
 * 4. 비로그인 = 'guest', 로그인인데 tier 없으면 = 'free'
 * 
 * 기존 코드에 영향을 주지 않는 독립 Context입니다.
 */

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useBrowserClient } from '@/lib/supabase/useBrowserClient';

// ============================================================
// TYPES
// ============================================================
export type UserTier = 'guest' | 'free' | 'pro' | 'elite';

interface TierContextValue {
    /** 현재 유저의 등급 */
    tier: UserTier;
    /** 데이터 로딩 중 여부 */
    loading: boolean;
    /** 인증·프로필 조회로 무료임을 확인한 경우만 true */
    confirmedFree: boolean;
    loadingAuthClient: boolean;
    /** 유저가 로그인 상태인지 */
    isLoggedIn: boolean;
    /** 관리자 여부 */
    isAdmin: boolean;
    /** 특정 등급 이상인지 확인 */
    hasAccess: (requiredTier: UserTier) => boolean;
    /** 등급을 수동으로 새로고침 (결제 후 등) */
    refreshTier: () => Promise<void>;
}

// ============================================================
// TIER HIERARCHY (높을수록 상위)
// ============================================================
const TIER_LEVEL: Record<UserTier, number> = {
    guest: 0,
    free: 1,
    pro: 2,
    elite: 3,
};

// Admin email whitelist (env: NEXT_PUBLIC_ADMIN_EMAILS=a@b.com,c@d.com)
const ADMIN_EMAILS = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || '')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);

// ============================================================
// CONTEXT
// ============================================================
const TierContext = createContext<TierContextValue>({
    tier: 'guest',
    confirmedFree: false,
    loadingAuthClient: false,
    loading: true,
    isLoggedIn: false,
    isAdmin: false,
    hasAccess: () => false,
    refreshTier: async () => { },
});

// ============================================================
// PROVIDER
// ============================================================
export function TierProvider({ children }: { children: React.ReactNode }) {
    const supabase = useBrowserClient();
    const [tier, setTier] = useState<UserTier>('guest');
    const [loading, setLoading] = useState(true);
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);
    const [confirmedFree, setConfirmedFree] = useState(false);
    const requestId = useRef(0);
    const guestCheck = useRef<Promise<boolean> | null>(null);
    const profileOwner = useRef<string | null>(null);

    const fetchTier = useCallback(async () => {
        if (!supabase) return;
        const request = ++requestId.current;
        setConfirmedFree(false);
        try {
            const auth = supabase.auth.getUser();
            guestCheck.current = auth.then(({ data, error }) =>
                !data.user && (!error || error.name === 'AuthSessionMissingError'), () => false);
            const { data: { user }, error: authError } = await auth;
            if (request !== requestId.current) return;

            if (!user) {
                setConfirmedFree(!authError || authError.name === 'AuthSessionMissingError');
                profileOwner.current = null;
                setTier('guest');
                setIsLoggedIn(false);
                setIsAdmin(false);
                setLoading(false);
                return;
            }

            if (profileOwner.current !== user.id) {
                profileOwner.current = user.id;
                setTier('guest');
                setLoading(true);
            }
            setIsLoggedIn(true);

            // Admin check
            const email = (user.email || '').toLowerCase();
            const admin = ADMIN_EMAILS.includes(email);
            setIsAdmin(admin);

            if (admin) {
                console.log('[TierContext] 🛡️ Admin detected:', email, '→ forced elite');
                setTier('elite');
                setLoading(false);
                return;
            }

            // user_profiles 테이블에서 tier 조회
            const { data: profile, error: profileError } = await supabase
                .from('user_profiles')
                .select('tier')
                .eq('user_id', user.id)
                .maybeSingle();
            if (request !== requestId.current) return;

            const userTier = profile?.tier as UserTier | undefined;

            setConfirmedFree(!authError && !profileError && (userTier == null || userTier === 'free'));

            // [DEBUG] Trace tier resolution
            console.log('[TierContext] user_id:', user.id, '| profile:', profile, '| tier:', userTier);

            // tier 컬럼이 없거나 null이면 'free'
            if (userTier && ['free', 'pro', 'elite'].includes(userTier)) {
                setTier(userTier);
            } else {
                setTier('free');
            }
        } catch (err) {
            if (request !== requestId.current) return;
            // Supabase 연결 실패 시 안전하게 guest로 설정
            console.warn('[TierContext] Failed to fetch tier:', err);
            profileOwner.current = null;
            setIsAdmin(false);
            setTier('guest');
            setIsLoggedIn(false);
        } finally {
            if (request === requestId.current) setLoading(false);
        }
    }, [supabase]);

    useEffect(() => {
        if (!supabase) return;
        fetchTier();

        // Auth 상태 변경 감지 (로그인/로그아웃 시 자동 갱신)
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            if (session?.user) {
                if (profileOwner.current !== session.user.id) {
                    setTier('guest');
                    setIsLoggedIn(false);
                    setIsAdmin(false);
                    setLoading(true);
                }
                fetchTier();
            } else {
                const request = ++requestId.current;
                setConfirmedFree(_event === 'SIGNED_OUT');
                // SDK는 초기 인증 오류에도 INITIAL_SESSION(null)을 보낸다. 진행 중인 기존 인증 응답을 공유한다.
                if (_event === 'INITIAL_SESSION') void guestCheck.current?.then(guest => {
                    if (requestId.current === request) setConfirmedFree(guest);
                });
                profileOwner.current = null;
                setTier('guest');
                setIsLoggedIn(false);
                setIsAdmin(false);
                setLoading(false);
            }
        });

        return () => {
            requestId.current++;
            subscription.unsubscribe();
        };
    }, [fetchTier, supabase]);

    const hasAccess = useCallback((requiredTier: UserTier): boolean => {
        return TIER_LEVEL[tier] >= TIER_LEVEL[requiredTier];
    }, [tier]);

    const refreshTier = useCallback(async () => {
        setLoading(true);
        await fetchTier();
    }, [fetchTier]);

    const value = useMemo<TierContextValue>(() => ({
        tier,
        confirmedFree,
        loadingAuthClient: !supabase,
        loading,
        isLoggedIn,
        isAdmin,
        hasAccess,
        refreshTier,
    }), [tier, confirmedFree, supabase, loading, isLoggedIn, isAdmin, hasAccess, refreshTier]);

    return (
        <TierContext.Provider value={value}>
            {children}
        </TierContext.Provider>
    );
}

// ============================================================
// HOOK
// ============================================================
export function useTier(): TierContextValue {
    const context = useContext(TierContext);
    if (!context) {
        throw new Error('useTier must be used within a TierProvider');
    }
    return context;
}
