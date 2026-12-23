// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COVER_TRAVEL, coverTravelName } from '../../components/coverTravel';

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

    it('stays still under reduced motion', () => {
        const reduced = read('styles/cover-travel.css').split('@media (prefers-reduced-motion: reduce)')[1];
        expect(reduced).toMatch(/::view-transition-group\(\*\),\s*::view-transition-old\(\*\),\s*::view-transition-new\(\*\) \{\s*animation: none !important;/);
    });
});
