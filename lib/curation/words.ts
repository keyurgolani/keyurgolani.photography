import { hashValue } from '../catalog/review';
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

/**
 * The words saved on the item that the photo record's own have changed since, by what the save noted it held (`over`,
 * from savedOver()). The time of the save can't say: a later save of something else moves it, and a rollback changes
 * words with no time of its own. A save with no note was over none, or v2.1.0 made it, which is asked about once.
 */
export function outdatedWords(edits: CuratorEdits | null, record: ItemWords): Partial<ItemWords> {
    const names = WORDS.filter((name) => edits?.[name] !== undefined && !same(edits[name], record[name]) && (edits.over?.[name] ?? hashValue(null)) !== hashValue(record[name]));
    return Object.fromEntries(names.map((name) => [name, edits?.[name]]));
}

/** The edits without the words that are out of date, so what the photo record holds shows and stays. */
export function currentEdits(edits: CuratorEdits | null, outdated: Partial<ItemWords>): CuratorEdits | null {
    return edits && (Object.fromEntries(Object.entries(edits).filter(([name]) => !Object.hasOwn(outdated, name))) as CuratorEdits);
}

/** `over` for a save of `typed`: the hash of each of the words the photo record holds now, with an earlier save's for those it leaves alone. */
export function savedOver(typed: Partial<ItemWords>, before: CuratorEdits | null, record: ItemWords): Pick<CuratorEdits, 'over'> {
    const over = Object.fromEntries(WORDS.flatMap((name) => {
        const held = typed[name] === undefined ? before?.over?.[name] : record[name] === null ? undefined : hashValue(record[name]);
        return held === undefined ? [] : [[name, held]];
    }));
    return Object.keys(over).length === 0 ? {} : { over };
}

/** The first of the words typed over ones (`shown`) the photo record has changed since. `edits` are the current ones: words saved there are the item's version's to check. */
export function typedOverOlder(typed: Partial<ItemWords>, shown: Partial<ItemWords> | undefined, edits: CuratorEdits | null, record: ItemWords): WordsName | null {
    return WORDS.find((name) => typed[name] !== undefined && shown?.[name] !== undefined && edits?.[name] === undefined && !same(shown[name], record[name])) ?? null;
}

/** The first of the item's out-of-date words an approval would use with nobody having seen the photo record's newer ones. */
export function unseenNewer(typed: Partial<ItemWords>, shown: Partial<ItemWords> | undefined, outdated: Partial<ItemWords>, record: ItemWords): WordsName | null {
    return WORDS.find((name) => outdated[name] !== undefined && typed[name] === undefined && (shown?.[name] === undefined || !same(shown[name], record[name]))) ?? null;
}
