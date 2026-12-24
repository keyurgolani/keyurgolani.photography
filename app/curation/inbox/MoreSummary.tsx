import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/** A folded part's own line, with the chevron Preview & publish's folded groups have, which turns when it opens. */
export default function MoreSummary({ children }: { children: ReactNode }) {
    return (
        <summary>
            <ChevronDown size={16} aria-hidden="true" />
            {children}
        </summary>
    );
}
