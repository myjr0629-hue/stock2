'use client';

import dynamic from 'next/dynamic';

// Keep the web chrome server-rendered on web routes, with no module load in the app shell.
export const LandingHeader = dynamic(() => import('./landing/LandingHeader').then(m => m.LandingHeader));
export const StickyFoundingBar = dynamic(() => import('./landing/StickyFoundingBar').then(m => m.StickyFoundingBar));
export const Footer = dynamic(() => import('./Footer').then(m => m.Footer));
export const CustomTickerBar = dynamic(() => import('./CustomTickerBar').then(m => m.CustomTickerBar));
export const AdminVisitorWidget = dynamic(() => import('./admin/AdminVisitorWidget').then(m => m.AdminVisitorWidget));
export const MobileHeader = dynamic(() => import('./mobile/MobileHeader').then(m => m.MobileHeader));
export const MobileBottomNav = dynamic(() => import('./mobile/MobileBottomNav').then(m => m.MobileBottomNav));
export const MobileLegalFooter = dynamic(() => import('./mobile/MobileLegalFooter').then(m => m.MobileLegalFooter));
