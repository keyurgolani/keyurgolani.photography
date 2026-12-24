// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// Two sizes under the page's own title, each named once, so headings that mean the same are the same.
describe('headings', () => {
  it.each([
    ["a series' name on Work", PUBLIC_SHEETS.work, '.seriesTitle', 'title'],
    ["a series' photographs", PUBLIC_SHEETS.series, '.sequenceHeading', 'title'],
    ['the next series', PUBLIC_SHEETS.series, '.nextTitle', 'title'],
    ["About's name plate", PUBLIC_SHEETS.about, '.fallbackFullName', 'title'],
    ['a chapter', PUBLIC_SHEETS.series, '.chapterTitle', 'subtitle'],
  ])('%s takes its size from the tokens', (_, file, selector, step) => {
    expect(value(file, selector, 'font-size')).toBe(`var(--gah-type-${step})`);
  });

  it("gives a photograph's title a chapter's size", () => {
    expect(value(PUBLIC_SHEETS.viewer, '.viewer', '--viewer-title-size')).toBe('var(--gah-type-subtitle)');
  });
});
