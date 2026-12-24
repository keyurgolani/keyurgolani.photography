// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ABOUT_THEMES_CSS } from '../../app/about/aboutThemes';

// Light and Bright mat a print in one of three steps: sm on a phone and for small prints, md, and the Viewer's lg. The
// first two are styles/themes.css's; the Viewer's test holds the third (components/viewer/__tests__/viewerThemes.test.ts).

const read = (file: string) => fs.readFileSync(file, 'utf8');
const themes = read('styles/themes.css');

/** A surround's mat and the line round it, in px, from its unblurred layers. */
function step(theme: 'light' | 'bright', size: 'sm' | 'md') {
    const at = themes.lastIndexOf(`html[data-theme='${theme}'] {`);
    const block = themes.slice(at, themes.indexOf('}', at));
    const value = new RegExp(`--gah-(?:slot-)?surround-${size}: (.*0 0 0 .*);`).exec(block)![1];
    const [mat, outer] = [...value.matchAll(/0 0 0 (\d+)px/g)].map((match) => Number(match[1]));
    return { mat, line: outer - mat };
}

const about = (theme: string, name: string, css = ABOUT_THEMES_CSS) =>
    new RegExp(`\\[data-theme=${theme}\\] \\[data-surface=about\\]\\{[^}]*?${name}:([^;}]+)`).exec(css)?.[1];
const PHONE = ABOUT_THEMES_CSS.slice(ABOUT_THEMES_CSS.indexOf('@media (max-width:39.99rem)'));

describe('mat steps', () => {
    it('are 6 and 11 in Light, 5 and 10 in Bright', () => {
        expect([step('light', 'sm'), step('light', 'md')]).toEqual([{ mat: 6, line: 1 }, { mat: 11, line: 1 }]);
        expect([step('bright', 'sm'), step('bright', 'md')]).toEqual([{ mat: 5, line: 1 }, { mat: 10, line: 2 }]);
    });

    it("are About's portrait's: md, and sm on a phone", () => {
        expect(read('app/about/about.module.css')).toContain(`--about-frame: var(--lts-frame-width, ${step('light', 'md').mat}px);`);
        expect(about('bright', '--lts-frame-width')).toBe(`${step('bright', 'md').mat}px`);
        expect(about('light', '--lts-frame-width', PHONE)).toBe(`${step('light', 'sm').mat}px`);
        expect(about('bright', '--lts-frame-width', PHONE)).toBe(`${step('bright', 'sm').mat}px`);
        expect([about('bright', '--lts-shadow'), about('bright', '--lts-shadow', PHONE)]).toEqual(['0 0 0 2px var(--gah-ink)', '0 0 0 1px var(--gah-ink)']);
    });

    it("are Home's: md round Light's photograph, sm on a phone and round the portrait", () => {
        const light = [...read('components/home/HomeChrome.module.css').matchAll(/data-theme='light'\]\) \.root \{[^}]*?--gah-stage-surround: ([^;]+);/g)].map((match) => match[1]);
        expect(light).toEqual(['var(--gah-surround-md)', 'var(--gah-surround-sm)']);
        const portrait = read('components/ProfilePicture.module.css');
        expect(portrait).toContain('0 0 0 6px #f8f5ee,\n    0 0 0 7px');
        expect(portrait).toContain('box-shadow: 0 0 0 5px #fff, 0 0 0 6px var(--gah-ink);');
    });
});
