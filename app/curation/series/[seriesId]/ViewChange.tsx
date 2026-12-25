'use client';

import { useEffect, useRef } from 'react';
import { useLiveMessage } from '@/components/liveMessage';

/**
 * Says the change between a series and its descriptions. Both are the series' own address, told apart by its query, and
 * PageAnnouncer goes by the path. Rendered in the same place by both, so it's there through the change.
 */
export default function ViewChange({ describing, name }: { describing: boolean; name: string }) {
    const last = useRef(describing);
    const { message, say } = useLiveMessage();
    useEffect(() => {
        if (last.current === describing) return;
        last.current = describing;
        say(name);
    }, [describing, name, say]);
    return (
        <p className="sr-only" aria-live="polite" data-view-announcer="">
            {message}
        </p>
    );
}
