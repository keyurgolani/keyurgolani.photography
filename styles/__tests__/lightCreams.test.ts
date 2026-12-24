// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => fs.readFileSync(file, 'utf8');
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => [1, 3, 5].reduce((sum, i, n) => sum + lin(Number.parseInt(hex.slice(i, i + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][n], 0);
const contrast = (a: string, b: string) => {
    const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
};

describe("Light's papers", () => {
    const css = read('styles/themes.css');
    const light = [...css.matchAll(/html\[data-theme='light'\] \{([^}]*)\}/g)].map((match) => match[1]).join('');
    const token = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(light)![1];

    it('are four: the ground, the surface, the raised sheet and the mat, which a button and a focus ring write in', () => {
        const creams = [...light.matchAll(/#[0-9a-f]{6}/g)].map(([hex]) => hex).filter((hex) => luminance(hex) > 0.6);
        expect([...new Set(creams)].sort()).toEqual(['--gah-ground', '--gah-surface', '--gah-raised', '--gah-mat-fill'].map(token).sort());
        expect(contrast(token('--gah-action-ink'), token('--gah-action'))).toBeGreaterThanOrEqual(7);
    });

    it("gives the photograph page's bars the raised sheet, as the menu has", () => {
        expect(/data-theme='light'\]\) \.viewer \{\n[^}]*--cc-chrome: ([^;]+);/.exec(read('components/viewer/StoryViewer.module.css'))?.[1]).toBe('var(--gah-raised)');
    });
});
