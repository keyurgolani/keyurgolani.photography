// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../SeriesPage.module.css', import.meta.url)), 'utf8'));

/** What `selector` gives `prop`, by the width each rule starts at ('' for the base one). */
function byWidth(selector: string, prop: string): Record<string, string> {
    const found: Record<string, string> = {};
    css.walkDecls(prop, (decl) => {
        const rule = decl.parent;
        if (rule?.type !== 'rule' || !('selector' in rule) || rule.selector !== selector) return;
        const at = rule.parent as AtRule;
        found[at.type === 'atrule' ? at.params : ''] = decl.value;
    });
    return found;
}

describe('the sequence\'s layout', () => {
    it('is one across on a phone, two from 30rem, and full rows from 40rem, the same in every theme', () => {
        expect(byWidth('.entries', 'grid-template-columns')).toEqual({ '': 'minmax(0, 1fr)', '(min-width: 30rem)': 'repeat(2, minmax(0, 1fr))' });
        expect(byWidth('.entries', 'display')).toEqual({ '': 'grid', '(min-width: 40rem)': 'flex' });
        // The properties SeriesSequence puts on each entry (rows.ts).
        expect(byWidth('.item', 'width')).toEqual({
            '(min-width: 40rem)': 'calc((100% - var(--gaps) * var(--column-gap)) * var(--share) - 0.1px)',
            '(min-width: 64rem)': 'calc((100% - var(--wide-gaps) * var(--column-gap)) * var(--wide-share) - 0.1px)',
        });
    });
});
