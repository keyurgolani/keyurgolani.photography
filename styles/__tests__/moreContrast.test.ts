// @vitest-environment node
import fs from 'node:fs';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';

const read = (file: string) => postcss.parse(fs.readFileSync(file, 'utf8'));

describe('where the visitor asks for more contrast', () => {
    it('every softer ink is the ink and every hairline the strong rule, in every theme and after its own block', () => {
        const seen: { selector: string; theme: boolean; decls?: Record<string, string> }[] = [];
        read('styles/themes.css').walkRules(/^html\[data-theme/, (rule) => {
            const media = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : '';
            const decls: Record<string, string> = {};
            rule.walkDecls((decl) => void (decls[decl.prop] = decl.value));
            if (media === '(prefers-contrast: more)') seen.push({ selector: rule.selector, theme: false, decls });
            else if (!media && (decls['--gah-ink-muted'] || decls['--gah-caption-ink'])) seen.push({ selector: rule.selector, theme: true });
        });
        expect(seen.at(-1)).toEqual({
            selector: 'html[data-theme]',
            theme: false,
            decls: { '--gah-ink-soft': 'var(--gah-ink)', '--gah-ink-muted': 'var(--gah-ink)', '--gah-label': 'var(--gah-ink)', '--gah-caption-ink': 'var(--gah-ink)', '--gah-rule': 'var(--gah-rule-strong)' },
        });
        expect(seen.filter(({ theme }) => !theme)).toHaveLength(1);
    });

    it("Home's sentence takes its title's ink, light or dark", () => {
        const found: string[] = [];
        read('components/home/CatalogHome.module.css').walkAtRules('media', (media) => {
            if (media.params === '(prefers-contrast: more)') found.push(media.toString().replace(/\s+/g, ' '));
        });
        expect(found).toEqual(['@media (prefers-contrast: more) { .statement { color: inherit; } }']);
    });
});
