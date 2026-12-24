// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

// The statement size is the serif's, for the owner's words. The site's own sentences are smaller, in the sans.
describe('a message from the site', () => {
  it.each([
    ['a missing or failed page', PUBLIC_SHEETS.status, '.text'],
    ['a photograph that has gone', PUBLIC_SHEETS.viewer, '.unavailableText'],
    ['Work with nothing on it', PUBLIC_SHEETS.work, '.empty'],
  ])('on %s is at the body size', (_, file, selector) => {
    expect(value(file, selector, 'font-size')).toBe('var(--gah-type-body)');
  });
});
