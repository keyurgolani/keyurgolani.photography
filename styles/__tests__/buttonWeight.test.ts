// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// Two buttons side by side read as a pair, so the fill alone says which comes first.
describe('buttons', () => {
  it.each([
    ['Enter the series', PUBLIC_SHEETS.home, '.enter'],
    ['All bodies of work on Home', PUBLIC_SHEETS.home, '.work'],
    ["Home's Try again", PUBLIC_SHEETS.home, '.action'],
    ['Pause', PUBLIC_SHEETS.controls, '.playback'],
    ['Show more', PUBLIC_SHEETS.series, '.moreButton'],
    ["a photograph's Close and Zoom", PUBLIC_SHEETS.viewer, '.control'],
    ["the missing page's", PUBLIC_SHEETS.status, '.actions > a'],
  ])('%s has medium words', (_, file, selector) => {
    expect(value(file, selector, 'font-weight')).toBe('500');
  });

  it.each([
    ['All bodies of work on a series', PUBLIC_SHEETS.series, '.allWork'],
    ["Work's foot", PUBLIC_SHEETS.work, '.footLink'],
  ])('%s, an underlined link, stays regular', (_, file, selector) => {
    expect(value(file, selector, 'font-weight')).toBeUndefined();
  });
});
