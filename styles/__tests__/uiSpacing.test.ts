// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// The label tokens are for 12 px labels: at 14 px the menu's words are set as the face comes, and so is every other control.
describe('interface words', () => {
  it.each([
    ['Home\'s Pause', PUBLIC_SHEETS.controls, '.playback'],
    ['Show more', PUBLIC_SHEETS.series, '.moreButton'],
    ['All bodies of work', PUBLIC_SHEETS.series, '.allWork'],
    ["Work's foot", PUBLIC_SHEETS.work, '.footLink'],
    ["About's foot", PUBLIC_SHEETS.about, '.footLink'],
  ])('%s has no letter spacing of its own', (_, file, selector) => {
    expect(value(file, selector, 'font-size')).toBe('var(--gah-type-ui)');
    expect(value(file, selector, 'letter-spacing')).toBeUndefined();
  });
});
