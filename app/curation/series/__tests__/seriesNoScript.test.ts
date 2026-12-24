import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Without JavaScript the boundary refuses every post from these pages, and rightly, with a bare "Forbidden" that takes
// the typed words with it. So both pages say so above their forms (final-curator-x3).
describe('the Series pages without JavaScript', () => {
    it.each(['app/curation/series/page.tsx', 'app/curation/series/[seriesId]/page.tsx'])('%s says changes need it, above its forms', (file) => {
        const source = readFileSync(file, 'utf8');
        const note = source.match(/<noscript>\s*<p className=\{series\.lead\}>Changes here need JavaScript\. Nothing is written without it\.<\/p>\s*<\/noscript>/);
        expect(note).not.toBeNull();
        expect(note!.index).toBeLessThan(source.indexOf('<Turns>'));
    });
});
