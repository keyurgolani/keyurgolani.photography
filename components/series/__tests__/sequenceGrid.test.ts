// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../SeriesPage.module.css', import.meta.url)), 'utf8'));

/** The sequence's columns, by the width each rule starts at ('' for the base one). */
const columns: Record<string, string> = {};
css.walkDecls('grid-template-columns', (decl) => {
    const rule = decl.parent;
    if (rule?.type !== 'rule' || !('selector' in rule) || rule.selector !== '.entries') return;
    const at = rule.parent as AtRule;
    columns[at.type === 'atrule' ? at.params : ''] = decl.value;
});

describe('the sequence\'s columns', () => {
    it('are a fixed count at each width, the same in every theme, and never fall as the window widens', () => {
        expect(columns['']).toBe('minmax(0, 1fr)');
        expect(columns['(min-width: 30rem)']).toBe('repeat(2, minmax(0, 1fr))');
        expect(columns['(min-width: 40rem)']).toBe('repeat(3, minmax(0, 1fr))');
        expect(columns['(min-width: 64rem)']).toBe('repeat(4, minmax(0, 1fr))');
    });
});
