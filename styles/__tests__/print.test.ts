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
        // The root layout's, and the page that stands in when the layout itself fails.
        for (const file of ['app/layout.tsx', 'app/global-error.tsx']) expect(read(file), file).toContain('<link rel="stylesheet" href="/print.css" media="print" />');
    });

    it('names only attributes and ids the pages still render', () => {
        const names = selectors.join(' ');
        const hooks = new Set([...names.matchAll(/\[(data-[a-z-]+)/g)].map((match) => match[1]));
        expect(hooks.size).toBeGreaterThan(15);
        for (const hook of hooks) expect(source, hook).toContain(hook);
        for (const [, id] of names.matchAll(/#([a-z-]+)/g)) expect(source, id).toContain(id);
        expect(source).toContain('aria-label="Primary"');
    });

    it('keeps the line that says whose photographs these are, and drops the rest of a foot', () => {
        expect(selectors.join(',')).toContain('footer > :not([data-copyright])');
        expect(selectors.flatMap((selector) => selector.split(/,\s*/))).not.toContain('footer');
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

    it("puts Home's photograph back in the page's flow, so its title starts under it", () => {
        // Every box of the slide that HomeSequence.module.css lays over the screen, and no other, is static on paper.
        const laidOver: string[] = [];
        postcss.parse(read('components/home/HomeSequence.module.css')).walkRules((rule) => {
            if (rule.selector.includes('slide') || rule.selector === '.carousel') rule.walkDecls('position', (decl) => void (decl.value === 'absolute' && laidOver.push(rule.selector)));
        });
        expect(new Set(laidOver)).toEqual(new Set(['.slide', '.slideImage', '.slide > picture', '.carousel']));
        for (const selector of ['[data-photo-id]', '[data-photo-id] img', '[data-photo-id] > picture', '[data-home-carousel]']) {
            const positions: string[] = [];
            sheet.walkRules((rule) => {
                if (rule.selectors.includes(selector)) rule.walkDecls('position', (decl) => void positions.push(decl.value));
            });
            expect(positions, selector).toEqual(['static']);
        }
    });

    it("sizes Home's photograph by the sheet where the screen sizes it by its slide, which has no height on paper", () => {
        const set = (selector: string) => {
            const values: Record<string, string> = {};
            sheet.walkRules((rule) => {
                if (rule.selectors.includes(selector)) rule.walkDecls((decl) => void (values[decl.prop] = decl.value));
            });
            return values;
        };
        expect(read('components/home/HomeSequence.module.css')).toContain('container-type: size');
        expect(set('[data-photo-id]')['container-type']).toBe('normal');
        expect(set('[data-photo-id] > picture')).toMatchObject({ width: 'auto', height: 'auto' });
    });

    it("prints Home's photograph as wide as the sheet, whatever size the screen asked for, and a tall one whole", () => {
        const image: Record<string, string> = {};
        sheet.walkRules((rule) => {
            if (rule.selectors.includes('[data-photo-id] img')) rule.walkDecls((decl) => void (image[decl.prop] = decl.value));
        });
        expect(image).toMatchObject({ width: '100%', 'max-height': '75vh', 'object-fit': 'contain', 'object-position': 'left top' });
    });

    it('outranks the CSS modules, whose place in the cascade it can\'t know', () => {
        sheet.walkDecls((decl) => {
            if (!decl.prop.startsWith('break-')) expect(decl.important, `${decl.prop}: ${decl.value}`).toBe(true);
        });
    });
});
