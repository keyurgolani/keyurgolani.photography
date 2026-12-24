import { codePointName, FIELD_LIMITS, plainText } from '../catalog/plain-text';

/**
 * Owner text the curation commands store: a description or a reason. It
 * follows #13's plain-text rules for owner copy (lib/catalog/plain-text.ts):
 * trimmed, NFC, one line, and none of the characters a reader can't see. On
 * top of those, the inbox keeps its own limits: the text must say something,
 * it holds no markup, and a reason is at most MAX_REASON_LENGTH characters.
 * A description takes `alt`'s limit, since approval stores it as the alt.
 */

export const MAX_DESCRIPTION_LENGTH = FIELD_LIMITS.alt;
export const MAX_REASON_LENGTH = 500;

const MARKUP = /<[^>]*>/u;

export type TextCheck = { ok: true; text: string } | { ok: false; problem: string };

export function ownerText(value: string, { field, max }: { field: string; max: number }): TextCheck {
    const checked = plainText(value, { limit: max });
    if (!checked.ok) {
        const { problem } = checked;
        if (problem.kind === 'line-break') return { ok: false, problem: `${field} can't hold a line break.` };
        if (problem.kind === 'length') return { ok: false, problem: `${field} is ${problem.length} characters, and the most is ${problem.limit}.` };
        return { ok: false, problem: `${field} can't hold ${problem.why} (${codePointName(problem.codePoint)} at character ${problem.index}).` };
    }
    const { text } = checked;
    if (text.length === 0) return { ok: false, problem: `${field} needs some text.` };
    if (MARKUP.test(text)) return { ok: false, problem: `${field} is plain text, so it can't hold markup.` };
    return { ok: true, text };
}

/**
 * A refusal of `value` in a photographer's words, for the page: where the character is by the words before it, not by
 * its code, and how much to take out. The commands keep the code, which helps in a file. Any other refusal stays as it is.
 */
export function plainer(problem: string, value: string): string {
    const said = (count: string | number) => Number(count).toLocaleString('en-US');
    const kept = (_: string, index: string) => {
        const before = [...value.replace(/\r\n?/g, '\n').trim()].slice(0, Number(index) - 1).join('').trim().split(/\s+/).slice(-3).join(' ').slice(-40);
        return ` has a character that can't be kept, ${before === '' ? 'at its start' : `right after “${before}”`}. Delete it, or type that part again.`;
    };
    return problem
        .replace(/ can't hold .* \(U\+[0-9A-F]+ at character (\d+)\)\./, kept)
        .replace(/ has U\+[0-9A-F]+, .*, at character (\d+)\./, kept)
        .replace(/ is (\d+) characters, and the most is (\d+)\./, (_, length: string, limit: string) => ` is ${said(length)} characters, and the most is ${said(limit)}. Take ${said(Number(length) - Number(limit))} out.`);
}
