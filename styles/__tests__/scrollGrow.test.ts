// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Container, type Document } from 'postcss';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const css = postcss.parse(read('styles/scroll-grow.css'), { from: 'styles/scroll-grow.css' });

describe('scroll-grow', () => {
    it('is worn by Work and by a sequence, and neither has a scale of its own to drift from it', () => {
        for (const file of ['components/work/SeriesCatalog.tsx', 'components/series/SeriesSequence.tsx']) {
            expect(read(file)).toMatch(/data-grow=""/);
            expect(read(file)).toMatch(/data-grow-copy=""/);
        }
        for (const file of ['components/work/SeriesCatalog.module.css', 'components/series/SeriesPage.module.css']) expect(read(file)).not.toMatch(/--grow-|view-timeline|animation-timeline/);
    });

    it('moves scale and opacity alone, so it can never shift the layout', () => {
        const animated = new Set<string>();
        css.walkAtRules('keyframes', (frames) => {
            frames.walkDecls((decl) => {
                if (decl.prop !== 'animation-timing-function') animated.add(decl.prop);
            });
        });
        expect([...animated].sort()).toEqual(['opacity', 'scale']);
    });

    it('animates only on a screen, with motion allowed, where view timelines work, and never a card with focus in it', () => {
        let rules = 0;
        css.walkDecls(/^(animation|animation-name|view-timeline)$/, (decl) => {
            const around: string[] = [];
            for (let node: Container | Document | undefined = decl.parent; node; node = node.parent) if (node.type === 'atrule') around.push(`${(node as AtRule).name} ${(node as AtRule).params}`);
            expect(around).toContain('media screen and (prefers-reduced-motion: no-preference)');
            expect(around.some((at) => at.startsWith('supports') && at.includes('animation-timeline: view()'))).toBe(true);
            if (decl.prop === 'view-timeline') return;
            rules++;
            for (const selector of postcss.list.comma((decl.parent as { selector?: string }).selector ?? '')) expect(selector).toMatch(/^\[data-grow\]:not\(:has\(:focus-visible\)\)/);
        });
        expect(rules).toBe(4);
    });

    it('never fades a photograph on a pale ground, where a fade reads as a washed-out print', () => {
        const dims: string[] = [];
        css.walkRules((rule) => {
            if (rule.selector.includes("[data-theme='light']")) rule.walkDecls(/^--grow-dim/, (decl) => void dims.push(`${decl.prop}: ${decl.value}`));
        });
        expect(dims).toEqual(['--grow-dim-from: 1', '--grow-dim-to: 1']);
    });

    it("keeps the words' floor where every theme's label still reads at 4.5:1", () => {
        expect(read('styles/scroll-grow.css')).toContain('--grow-copy-from: 0.92;');
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        const luminance = (rgb: number[]) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
        const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
        // The faintest words on a card, and their ground: Light's and Bright's label are the ones near the line. Dark's
        // and Black's are the ink at 62%, flattened on their ground.
        for (const [ink, ground] of [['#594f44', '#ebe5d9'], ['#5c5c5c', '#ffffff'], ['#9a9c9b', '#080a09'], ['#9e9e9e', '#000000']]) {
            const [text, back] = [rgb(ink), rgb(ground)];
            const [light, dark] = [luminance(text.map((v, i) => v * 0.92 + back[i] * 0.08)), luminance(back)].sort((a, b) => b - a);
            expect((light + 0.05) / (dark + 0.05), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("starts Work's first row whole, one entry on a phone and two from 768 px, after every rule it has to win over", () => {
        const whole = ['--grow-from: 1', '--grow-dim-from: 1', '--grow-image: 1', '--grow-copy-from: 1'];
        const rows: Record<string, { media: string; decls: string[]; at: number }> = {};
        let black = -1;
        css.walkRules((rule) => {
            const at = css.toString().indexOf(rule.selector);
            if (rule.selector.startsWith("html[data-theme='black']")) black = at;
            if (!rule.selector.startsWith('li:')) return;
            const media = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : '';
            rows[rule.selector] = { media, at, decls: rule.nodes.filter((node) => node.type === 'decl').map((decl) => `${decl.prop}: ${decl.value}`) };
        });
        const cover = '> [data-grow]:has([data-cover])';
        expect(rows[`li:first-child ${cover}`]).toMatchObject({ media: '', decls: whole });
        expect(rows[`li:nth-child(2) ${cover}`]).toMatchObject({ media: '(min-width: 768px)', decls: whole });
        for (const { at } of Object.values(rows)) expect(at).toBeGreaterThan(black);
    });
});
