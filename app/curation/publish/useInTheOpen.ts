import { useState } from 'react';
import { asksForYou, type LedgerRow, type PublishWarning } from '@/lib/curation/publish-facts';

/**
 * The rows that stay in the open: each that asks for something, and one that did when this page opened, so a row
 * doesn't fold itself away under the press that settled it.
 */
export function useInTheOpen(rows: readonly LedgerRow[], warnings: readonly PublishWarning[]): ReadonlySet<string> {
    const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
    const more = rows.filter((row) => !open.has(row.id) && asksForYou(row, warnings)).map((row) => row.id);
    if (more.length === 0) return open;
    const next = new Set([...open, ...more]);
    setOpen(next);
    return next;
}
