'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { navigation } from './journey';

/**
 * Lets moveOn() open the next item inside this page. Loading a page for it left the screen empty for about 0.3 s
 * after every approval. The item is keyed by its ID (InboxDetailView), so it starts afresh, as on a page load, and
 * LandOnItem places it, so the router leaves the scroll alone.
 */
export default function InPage() {
    const router = useRouter();
    useEffect(() => {
        navigation.within = (url) => router.replace(url, { scroll: false });
        return () => void (navigation.within = null);
    }, [router]);
    return null;
}
