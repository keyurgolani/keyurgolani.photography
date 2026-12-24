// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// The three places with whole paragraphs to read.
describe('a line of reading', () => {
  it.each([
    ["a series' statement", PUBLIC_SHEETS.series, '.statement'],
    ["About's statement", PUBLIC_SHEETS.about, '.paragraph'],
    ["a photograph's caption", PUBLIC_SHEETS.viewer, '.caption'],
    ["a photograph's description", PUBLIC_SHEETS.viewer, '.descriptionText'],
  ])('is one length: %s', (_, file, selector) => {
    expect(value(file, selector, 'max-width')).toBe('var(--gah-measure)');
  });
});
