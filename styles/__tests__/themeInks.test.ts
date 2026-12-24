// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ABOUT_THEMES_CSS } from '../../app/about/aboutThemes';

const read = (file: string) => fs.readFileSync(file, 'utf8');

// Each theme has two softer inks, --gah-ink-soft for words and --gah-caption-ink for the words by a photograph, and one
// hairline, --gah-rule, all in styles/themes.css. A surface that mixes its own ends up a shade nobody can see the use of.
describe('the inks and hairlines', () => {
    it("keep a small label as quiet as the facts it names, in every theme", () => {
        expect(read('styles/tokens.css')).toContain('--gah-label: var(--gah-ink-muted);');
        const themes = read('styles/themes.css');
        const muted = [...themes.matchAll(/--gah-ink-muted: ([#r][^;]+);(?:\n\s*--gah-label: ([^;]+);)?/g)].map((match) => [match[1], match[2] ?? match[1]]);
        expect(muted).toHaveLength(3);
        for (const [ink, label] of muted) expect(label).toBe(ink);
        expect(themes.match(/--gah-label: #/g), 'Light and Bright alone name theirs').toHaveLength(2);
    });

    it("are the site's on Home, whose sentence takes the caption ink", () => {
        const chrome = read('components/home/HomeChrome.module.css');
        const own = [...chrome.matchAll(/([^\n}]*)\{[^}]*--gah-scrim-ink-soft:/g)].map((match) => match[1].trim());
        expect(own, "only a dark photograph's light ink is Home's own").toEqual([":global(html[data-theme='light']) .root[data-copy-tone='dark']", ":global(html[data-theme='bright']) .root[data-copy-tone='dark']", ":global(html:is([data-theme='light'], [data-theme='bright'])) .root[data-copy-tone='dark']"]);
        // The last is an upright phone's, whose words are on the ground: the site's own again.
        expect(chrome).toContain('--gah-scrim-ink-soft: var(--gah-ink-soft);');
        expect(read('components/home/CatalogHome.module.css')).toContain('color: var(--gah-scrim-ink-soft, var(--gah-caption-ink, var(--gah-ink-soft)));');
    });

    it("are the site's on the photograph page", () => {
        // The surface's own tokens, and what the themes set over them.
        const viewer = read('styles/surfaces/chromatic-chapters.css') + read('components/viewer/StoryViewer.module.css');
        const set = (name: string) => [...viewer.matchAll(new RegExp(`${name}: ([^;]+);`, 'g'))].map((match) => match[1]);
        expect([set('--cc-ink-soft'), set('--cc-rule')]).toEqual([['var(--gah-ink-soft)', 'var(--gah-caption-ink)'], ['var(--gah-rule)']]);
    });

    it("are the site's on About, in every theme", () => {
        expect([...ABOUT_THEMES_CSS.matchAll(/--lts-(?:paper|ink|ink-soft|rule-strong):([^;}]+)/g)].map((match) => match[1])).toEqual(['var(--gah-ground)', 'var(--gah-ink)', 'var(--gah-ink-soft)', 'var(--gah-rule-strong)']);
    });
});
