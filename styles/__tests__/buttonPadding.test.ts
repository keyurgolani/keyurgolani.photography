// @vitest-environment node
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// Close and Zoom are words in a bar, with no edge at rest, so they keep less.
it.each([
  ['Enter the series', PUBLIC_SHEETS.home, '.enter', '0.5rem 1rem'],
  ['All bodies of work on Home', PUBLIC_SHEETS.home, '.work', '0.5rem 1rem'],
  ["Home's Try again", PUBLIC_SHEETS.home, '.action', '0 1rem'],
  ['Show more', PUBLIC_SHEETS.series, '.moreButton', '0 1rem'],
  ["a photograph's Retry and details", PUBLIC_SHEETS.viewer, '.control', '0 1rem'],
  ["the missing page's", PUBLIC_SHEETS.status, '.actions > a', '0 1rem'],
  ['Sign in', 'app/curation/login/login.module.css', '.button', '0 1rem'],
])('%s has the same room beside its words as every button', (_, file, selector, padding) => {
  expect(value(file, selector, 'padding')).toBe(padding);
});
