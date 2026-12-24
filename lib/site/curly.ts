/**
 * The owner's words as a visitor sees and hears them: the straight marks a keyboard types, turned the way a book sets
 * them. The one place it's done, as the words leave for a page (the catalog's screens by way of words() in
 * lib/catalog/projections/shared.ts, About in app/about/). What's stored and what the curator edits stay as typed.
 */

/** Left as typed: `code`, an address, and feet, inches or minutes of arc where both marks are there, as in 5'10". */
const KEPT = /`[^`]*`|(?:https?:\/\/|mailto:|www\.)[^\s"<>]*[^\s"<>'.,;:!?)\]]|\b[\w-]+(?:\.[\w-]+)+\/[^\s"<>]*[^\s"<>'.,;:!?)\]]|\d'\s?\d+(?:\.\d+)?"/;
const MARK = new RegExp(`${KEPT.source}|['"]`, 'gi');

/** A mark after one of these, or at the very start, opens. */
const BEFORE_OPENING = /[\s([{<\-–—/‘“]/;
/** And only with a word after it: before one of these, or at the very end, it closes. */
const AFTER_CLOSING = /[\s)\]}>,.;:!?…\-–—]/;
/** Letters or figures left off the front of a word: '90s, '74, 'til, rock 'n' roll. */
const LEFT_OFF = /^(?:\d\ds?|n['’]|til|tis|twas|twere|neath)(?!\w)/i;
/** These are words of their own too, so they're cut short only where no mark further on closes them: a 'round table'. */
const MAYBE_LEFT_OFF = /^(?:em|cause|round|bout)(?!\w)/i;

export function curly(text: string): string {
    if (!/['"]/.test(text)) return text;
    let open = { '"': false, "'": false };
    /** The last character put down, since a mark is read by what comes before it once that is turned. */
    let last = '';
    let from = 0;
    let out = '';
    for (const { 0: found, index } of text.matchAll(MARK)) {
        out += text.slice(from, index);
        last = out.at(-1) ?? '';
        from = index + found.length;
        out += found === '"' || found === "'" ? turned(found) : found;

        function turned(mark: '"' | "'"): string {
            const [opening, closing] = mark === '"' ? ['“', '”'] : ['‘', '’'];
            const rest = text.slice(from);
            const next = rest[0] ?? '';
            const wordAfter = next !== '' && !AFTER_CLOSING.test(next);
            if (last === '' || BEFORE_OPENING.test(last)) {
                if (mark === "'" && (LEFT_OFF.test(rest) || (MAYBE_LEFT_OFF.test(rest) && !closesLater(mark, rest)))) return closing;
                if (wordAfter) {
                    open = { ...open, [mark]: true };
                    return opening;
                }
                // Alone between two spaces it's no quotation mark; after a dash it ends what broke off.
                return open[mark] ? close() : mark;
            }
            // 6' and 12", unless it ends words that are open: "since 2020".
            if (/\d/.test(last) && !/[a-z]/i.test(next) && !(open[mark] && !closesLater(mark, rest))) return mark;
            return mark === '"' || !/\w/.test(next) ? close() : closing;

            function close(): string {
                // An apostrophe at a word's end (the brothers' wrists) reads the same, so the words it stands in stay open.
                if (mark === '"' || !closesLater(mark, rest)) open = { ...open, [mark]: false };
                return closing;
            }
        }
    }
    return out + text.slice(from);
}

/** Whether another of these marks ends a word further on, before one starts one. */
function closesLater(mark: string, rest: string): boolean {
    for (let at = rest.indexOf(mark); at !== -1; at = rest.indexOf(mark, at + 1)) {
        const [before, after] = [at === 0 ? ' ' : rest[at - 1], rest[at + 1] ?? ' '];
        if (BEFORE_OPENING.test(before)) return false;
        if (!/\w/.test(after)) return true;
    }
    return false;
}
