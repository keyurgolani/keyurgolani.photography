// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

describe("a heading's lines and letters go with its size", () => {
  it.each([
    [PUBLIC_SHEETS.work, '.seriesTitle'],
    [PUBLIC_SHEETS.series, '.sequenceHeading'],
    [PUBLIC_SHEETS.series, '.nextTitle'],
    [PUBLIC_SHEETS.about, '.fallbackFullName'],
  ])('%s %s is set as a title', (file, selector) => {
    expect(value(file, selector, 'line-height')).toBe('var(--gah-title-leading)');
    expect(value(file, selector, 'letter-spacing')).toBe('var(--gah-title-tracking)');
  });

  it.each([
    [PUBLIC_SHEETS.series, '.chapterTitle'],
    [PUBLIC_SHEETS.viewer, '.title'],
    [PUBLIC_SHEETS.viewer, '.unavailableHeading'],
  ])('%s %s is set as a subtitle, with the letters every heading has', (file, selector) => {
    expect(value(file, selector, 'line-height')).toBe('var(--gah-subtitle-leading)');
    expect(value(file, selector, 'letter-spacing')).toBeUndefined();
  });
});
