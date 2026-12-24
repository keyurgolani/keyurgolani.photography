// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => fs.readFileSync(file, 'utf8');
const radius = (file: string, selector: string) => new RegExp(`\\n${selector.replace('.', '\\.')} \\{[^}]*?border-radius: ([^;]+);`).exec(read(file))?.[1];

// Bright is the square theme: its buttons, prints and menu have no corners, so nothing boxed may write a radius in.
describe("a box takes its corners from the theme", () => {
    it("has Bright's at none", () => {
        const bright = read('styles/themes.css');
        expect(bright).toContain('--gah-radius: 0px;');
        expect(bright).toContain('--gah-popover-radius: 0px;');
    });

    it.each([
        ["About's links", 'components/ExternalLinks.module.css', '.link', 'var(--gah-radius, 3px)'],
        ["Home's slideshow controls", 'components/home/HomeSequenceControls.module.css', '.controls', 'var(--gah-popover-radius, 26px)'],
        ["the theme menu's previews", 'styles/theme-menu-popover.css', '.theme-menu-preview', 'var(--gah-radius)'],
    ])('%s', (_, file, selector, value) => {
        expect(radius(file, selector)).toBe(value);
    });
});
