import type { AuthoredPhoto } from '../catalog/types';
import { canonicalJson } from '../storage/canonical';
import type { CuratorDescription, CuratorEdits } from './events';

/**
 * The words an item's form edits, as it shows them: the title, and the description or the decorative flag, each null
 * for none. An item and the photograph's row on its series' page both change them, so each write is checked here
 * against what the photo record holds by then.
 */
export interface ItemWords {
    title: string | null;
    description: CuratorDescription | null;
}
export const WORDS = ['title', 'description'] as const;
export type WordsName = (typeof WORDS)[number];

/** What the photo record holds. A description nobody reviewed is a suggestion, which the form doesn't show, so it's none. */
export function recordWords(photo: AuthoredPhoto | null): ItemWords {
    const alt = photo?.alt ?? null;
    return {
        title: photo?.title ?? null,
        description: alt === null || (alt.kind === 'described' && !alt.reviewed) ? null : alt.kind === 'decorative' ? { kind: 'decorative' } : { kind: 'described', text: alt.text },
    };
}

const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** The first of the words typed over ones (`shown`) the photo record has changed since. Words saved on the item are its version's to check. */
export function typedOverOlder(typed: Partial<ItemWords>, shown: Partial<ItemWords> | undefined, edits: CuratorEdits | null, record: ItemWords): WordsName | null {
    return WORDS.find((name) => typed[name] !== undefined && shown?.[name] !== undefined && edits?.[name] === undefined && !same(shown[name], record[name])) ?? null;
}
