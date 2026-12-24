// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('glass', () => {
    it('goes solid for reduced transparency and for more contrast, in tokens and in every theme', () => {
        for (const file of ['styles/tokens.css', 'styles/themes.css', 'styles/glass.css']) {
            expect(read(file), file).toContain('@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {');
        }
    });

    it("keeps its words at 4.5:1 over any photograph: each theme's tint, tone and sheen over every grey", () => {
        const tokens = read('styles/tokens.css');
        expect(tokens).toContain('--glass-tint: 66%;');
        expect(tokens).toContain('--glass-tint-control: 45%;');
        expect(read('styles/themes.css')).toMatch(/html\[data-theme='light'\] \{[^}]*--glass-tint-control: 66%;/);
        expect(tokens).toContain('--glass-tone: brightness(0.5);');
        expect(read('styles/themes.css').match(/--glass-tone: contrast\(0\.35\) brightness\(1\.5\);/g)).toHaveLength(2);
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        const luminance = (rgb: number[]) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
        const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
        const over = (top: number[], alpha: number, under: number[]) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));
        const dim = (v: number) => v * 0.5;
        const lift = (v: number) => Math.min(255, ((v - 127.5) * 0.35 + 127.5) * 1.5);
        // The sheen at its brightest, with the pointer's light on top of it.
        expect(tokens).toContain('--glass-glow: rgba(255, 255, 255, 0.07);');
        expect(tokens).toContain('--glass-sheen: linear-gradient(170deg, rgba(255, 255, 255, 0.07), transparent 55%);');
        const LIGHT = 1 - (1 - 0.07) ** 2;
        // [what, ground, tint, ink, ink's alpha, tone, the sheen's white at its brightest: on paper it only helps]
        const cases: [string, string, number, string, number, (v: number) => number, number][] = [
            ["Dark's menu", '#151917', 0.66, '#f4f6f5', 0.76, dim, LIGHT],
            ["Dark's nav", '#080a09', 0.66, '#f4f6f5', 0.76, dim, LIGHT],
            ["Dark's controls", '#080a09', 0.45, '#f4f6f5', 1, dim, LIGHT],
            ["Black's sheets", '#000000', 0.66, '#ffffff', 0.76, dim, LIGHT],
            ["Black's controls", '#000000', 0.45, '#f5f5f5', 1, dim, LIGHT],
            ["Light's menu", '#f5f1e8', 0.66, '#4d443a', 1, lift, 0],
            ["Light's nav", '#ebe5d9', 0.66, '#4d443a', 1, lift, 0],
            ["Light's controls", '#ebe5d9', 0.66, '#29231d', 1, lift, 0],
            // A browser that draws nothing behind the glass: the tint alone, over the photograph itself.
            ["Light's controls, the photograph as it is", '#ebe5d9', 0.66, '#29231d', 1, (v) => v, 0],
            ["Bright's controls, the photograph as it is", '#ffffff', 0.55, '#0b0b0b', 1, (v) => v, 0],
            ["Bright's sheets", '#ffffff', 0.7, '#333333', 1, lift, 0],
            ["Bright's controls", '#ffffff', 0.55, '#0b0b0b', 1, lift, 0],
        ];
        for (const [what, ground, tint, ink, alpha, tone, sheen] of cases) {
            for (let grey = 0; grey <= 255; grey += 15) {
                const sheet = over([255, 255, 255], sheen, over(rgb(ground), tint, [grey, grey, grey].map(tone)));
                const [light, dark] = [luminance(over(rgb(ink), alpha, sheet)), luminance(sheet)].sort((a, b) => b - a);
                expect((light + 0.05) / (dark + 0.05), `${what} over grey ${grey}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it('is one material: only styles/glass.css and the nav blur anything, and only the named surfaces wear it', () => {
        const wearers: string[] = [];
        for (const dir of ['app', 'components', 'styles']) {
            for (const file of fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })) {
                if (file.endsWith('.css') && /^\s*backdrop-filter:/m.test(read(path.join(dir, file)))) wearers.push(path.posix.join(dir, file.split(path.sep).join('/')));
            }
        }
        expect(wearers.sort()).toEqual(['components/site/SiteNav.module.css', 'styles/glass.css']);
        const marked = fs.readdirSync(path.join(ROOT, 'components'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx') && !file.includes('__tests__') && /data-glass=/.test(read(path.join('components', file))));
        expect(marked.map((file) => file.split(path.sep).join('/')).sort()).toEqual(['ThemeMenu.tsx', 'home/CatalogHome.tsx', 'home/HomeSequenceControls.tsx', 'site/SiteNav.tsx', 'viewer/ViewerChrome.tsx']);
    });
});

describe("the menu's bar", () => {
    it('blurs only as glass, over a photograph: on plain ground there is nothing behind it to soften', () => {
        const blurred: string[] = [];
        postcss.parse(read('components/site/SiteNav.module.css')).walkDecls('backdrop-filter', (decl) => {
            if (decl.value !== 'none') blurred.push((decl.parent as Rule).selector);
        });
        expect(blurred).toEqual(['nav.nav[data-glass]']);
    });
});
