// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COVER_TRAVEL, coverTravelName, homeLeave } from '../../components/coverTravel';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('a cover between Work and its series page', () => {
    it('has the same name in both, from the slug', () => {
        expect(coverTravelName('the-palouse')).toBe('cover-the-palouse');
        expect(read('components/work/SeriesCatalog.tsx')).toContain('travelName={coverTravelName(series.slug)}');
        expect(read('components/series/SeriesPage.tsx')).toContain('travelName={coverTravelName(page.slug)}');
    });

    it('moves only as that pair, by the class the stylesheet styles', () => {
        expect(COVER_TRAVEL).toEqual({ share: 'cover-travel', default: 'none' });
        expect(read('styles/cover-travel.css')).toContain('::view-transition-group(.cover-travel)');
    });

    it('leaves Home with a fade by Enter the series alone, as long as a page fade', () => {
        expect(homeLeave(true)).toEqual({ exit: 'home-leave', default: 'none' });
        expect(homeLeave(false)).toEqual({ exit: 'none', default: 'none' });
        expect(read('components/home/CatalogHome.tsx').match(/onNavigate=/g)).toHaveLength(1);
        expect(read('styles/cover-travel.css')).toMatch(/::view-transition-old\(\.home-leave\) \{\s*animation-duration: var\(--motion-base\)/);
    });

    it('passes under the menu, which takes no part, is Home\'s own on Home, and fades with the page when the theme changes', () => {
        const css = read('styles/cover-travel.css');
        expect(css).toContain("html:not([data-theme-fade]) nav[aria-label='Primary']:not([data-glass]) {\n  view-transition-name: site-menu;");
        expect(css).toMatch(/::view-transition-group\(site-menu\),\s*::view-transition-new\(site-menu\) \{\s*z-index: 1;\s*animation: none;/);
        expect(read('components/ThemeContext.tsx')).toContain("setAttribute('data-theme-fade', '')");
    });

    it("holds back Black's hover line over the place it lands in, and never the keyboard's ring", () => {
        const css = read('styles/cover-travel.css');
        expect(css).toContain("html[data-theme='black']:active-view-transition #series-cover:not(:focus-visible) ::after {\n  visibility: hidden;");
        // A rule of its own, so a browser without the pseudo-class loses it alone. The page's own rule sets no visibility.
        expect(read('components/series/SeriesPage.module.css')).toContain('.coverLink:hover:not(:focus-visible) .coverFrame::after');
        expect(read('components/series/returnPosition.ts')).toContain("COVER_ID = 'series-cover'");
    });

    it('stays still under reduced motion', () => {
        const reduced = read('styles/cover-travel.css').split('@media (prefers-reduced-motion: reduce)')[1];
        expect(reduced).toMatch(/::view-transition-group\(\*\),\s*::view-transition-old\(\*\),\s*::view-transition-new\(\*\) \{\s*animation: none !important;/);
    });
});
