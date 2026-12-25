// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../SeriesPage.module.css', import.meta.url)), 'utf8'));

/** Every value `selector` gives `prop`, in order. */
function values(selector: string, prop: string): string[] {
    const found: string[] = [];
    css.walkRules((rule) => {
        if (rule.selector === selector) rule.walkDecls(prop, (decl) => void found.push(decl.value));
    });
    return found;
}

describe('the title beside the cover, once the text is enlarged', () => {
    it('has a column its longest word fits, whatever else the page holds, and leaves the cover half the screen', () => {
        expect(values('.page > [data-cover]', 'grid-template')[0]).toMatch(/\/ minmax\(min-content, 1fr\) minmax\(0, min\(62%/);
        expect(values('[data-cover] .title', 'overflow-wrap')).toEqual(['break-word']);
        expect(values('.page > [data-cover] > *', 'contain')).toEqual(['inline-size']);
        for (const height of values('.page > [data-cover]', '--cover-height')) expect(height).toMatch(/^(clamp|max)\(50svh, /);
    });
});

describe('the dot between two places', () => {
    it('is held to the place before it, so no line starts with one, and is a pause to a screen reader', () => {
        // A no-break space before it, an ordinary one after.
        expect(values('.places li + li::before', 'content')).toEqual(["'\\A0\\B7  '", "'\\A0\\B7  ' / ' '"]);
    });
});
