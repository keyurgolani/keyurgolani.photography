import 'server-only';
import { diffCatalog } from '@/lib/catalog/diff';
import { readRevisionFile } from '@/lib/catalog/repository';
import { readReviewContext } from '@/lib/catalog/review-context';
import { readWorkingLayer } from '@/lib/catalog/working-layer';
import { changedView } from '@/lib/curation/publish-changed';
import type { ChangedView } from '@/lib/curation/publish-facts';
import { readRegistry } from '@/lib/identity/registry';

/** What the live revision changed, for History's live entry. Null when it can't be told: History reads the same without it. */
export async function loadChanged(root: string, beforeId: string, liveId: string): Promise<ChangedView | null> {
    try {
        const [before, live, layer, registry] = await Promise.all([readRevisionFile(root, beforeId), readRevisionFile(root, liveId), readWorkingLayer(root), readRegistry(root).catch(() => null)]);
        if (!before || !live) return null;
        const review = await readReviewContext(root, layer, live.revisionId);
        const diff = diffCatalog({ active: before, candidate: live.content, authored: null, registry: null });
        const view = changedView({ diff, layer, review, registry, before, live });
        return view.items.length > 0 ? view : null;
    } catch (error) {
        console.error(`[curation] History couldn't list what the live revision changed:`, error);
        return null;
    }
}
