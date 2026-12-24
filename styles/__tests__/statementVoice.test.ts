// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

describe("the owner's statement of a series", () => {
  it.each([
    ['Home', PUBLIC_SHEETS.home],
    ['Work', PUBLIC_SHEETS.work],
    ['the series', PUBLIC_SHEETS.series],
  ])('is in the serif, at one size, on %s', (_, file) => {
    expect(value(file, '.statement', 'font-family')).toBe('var(--gah-font-serif)');
    expect(value(file, '.statement', 'font-size')).toBe('var(--gah-type-statement)');
  });
});
