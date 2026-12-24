// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// A browser adds an outline's distance to the corner it goes round, so 1 px at 12 px off drew a 13 px bend round a square mat.
describe('the line round a matted photograph', () => {
  it('has square corners where the mat has', () => {
    const light = /html\[data-theme='light'\] \{\s*--gah-photo-radius: ([^;]+);/.exec(fs.readFileSync('styles/themes.css', 'utf8'));
    expect(light?.[1]).toBe('0px');
  });

  it("takes the print's corners for the focus ring too", () => {
    expect(value('app/globals.css', '[data-ring-room]', 'border-radius')).toBe('var(--gah-photo-radius, var(--gah-radius))');
    for (const link of ['.coverLink', '.entry', '.nextLink']) expect(value(PUBLIC_SHEETS.series, link, 'border-radius'), link).toBeUndefined();
  });
});
