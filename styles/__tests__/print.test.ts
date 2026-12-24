// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const sheet = postcss.parse(read('public/print.css'));
const source = ['app', 'components']
    .flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) => path.join(dir, file)))
    .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
    .map(read)
    .join('\n');

const selectors: string[] = [];
const paper: Record<string, string> = {};
sheet.walkRules((rule) => {
    selectors.push(rule.selector);
    if (rule.selector.startsWith('html[data-theme]')) rule.walkDecls((decl) => void (paper[decl.prop] = decl.value));
});

describe('the print sheet', () => {
    it('is linked for paper alone, so no page waits for it', () => {
        expect(read('app/layout.tsx')).toContain('<link rel="stylesheet" href="/print.css" media="print" />');
    });

    it('names only attributes and ids the pages still render', () => {
        const names = selectors.join(' ');
        const hooks = new Set([...names.matchAll(/\[(data-[a-z-]+)/g)].map((match) => match[1]));
        expect(hooks.size).toBeGreaterThan(15);
        for (const hook of hooks) expect(source, hook).toContain(hook);
        for (const [, id] of names.matchAll(/#([a-z-]+)/g)) expect(source, id).toContain(id);
        expect(source).toContain('aria-label="Primary"');
    });

    it("gives paper every ink a dark theme sets, so none prints pale", () => {
        const inks = new Set<string>();
        for (const file of ['styles/tokens.css', 'styles/themes.css', 'styles/surfaces/chromatic-chapters.css', 'styles/surfaces/light-takes-shape.css'])
            postcss.parse(read(file)).walkDecls(/^--(gah|cc|lts)-(?!type-)([a-z]+-)*(ink|label)(-soft|-muted)?$/, (decl) => void inks.add(decl.prop));
        // These show only over a fill that paper drops, or on the menu, which it hides.
        for (const unseen of ['--gah-action-hover-ink', '--gah-mark-ink']) inks.delete(unseen);
        expect(inks.size).toBeGreaterThan(8);
        for (const ink of inks) expect(paper[ink], ink).toMatch(/^#/);
    });

    it('outranks the CSS modules, whose place in the cascade it can\'t know', () => {
        sheet.walkDecls((decl) => {
            if (!decl.prop.startsWith('break-')) expect(decl.important, `${decl.prop}: ${decl.value}`).toBe(true);
        });
    });
});
