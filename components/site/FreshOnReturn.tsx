'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Puts a theme chosen since on a page that was away: the head script applies one from another tab, so this tells it as a tab would. */
function followTheme(): void {
    try {
        localStorage.getItem('theme');
    } catch {
        // Site data blocked: the choice lives only on this page, and the script would lose it.
        return;
    }
    window.dispatchEvent(new StorageEvent('storage', { key: 'theme' }));
}

/** The revision the site serves now, or null when that can't be told: offline, or nothing served. */
async function servedRevision(): Promise<string | null> {
    try {
        return (await fetch('/api/ready', { cache: 'no-store' })).headers.get('X-Catalog-Revision');
    } catch {
        return null;
    }
}

/**
 * Home, Work and About may be kept by the browser while the visitor is on
 * another site (proxy.ts KEPT_CACHE_CONTROL), so Back shows the page as it
 * was left. This catches up with what changed meanwhile: the theme, and,
 * only when another revision is live, the page's own content, so a
 * photograph taken off the site goes from a kept page too. The same revision
 * asks for nothing more, since a refresh would move Home to another
 * photograph. The Viewer asks for itself (ViewerShell).
 */
export default function FreshOnReturn() {
    const router = useRouter();
    useEffect(() => {
        const catchUp = async () => {
            followTheme();
            const shown = () => document.querySelector('[data-catalog-revision]')?.getAttribute('data-catalog-revision') ?? null;
            const before = shown();
            if (before === null) return;
            const served = await servedRevision();
            if (served !== null && served !== before && shown() === before) router.refresh();
        };
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) void catchUp();
        };
        window.addEventListener('pageshow', onPageShow);
        // Back without the kept page can still take the HTML the browser stored, with no question to the server.
        const [navigation] = performance.getEntriesByType?.('navigation') ?? [];
        if ((navigation as PerformanceNavigationTiming | undefined)?.type === 'back_forward') void catchUp();
        return () => window.removeEventListener('pageshow', onPageShow);
    }, [router]);
    return null;
}
