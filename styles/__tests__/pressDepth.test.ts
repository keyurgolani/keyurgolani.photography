// @vitest-environment node
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

const MOTION = '(prefers-reduced-motion: no-preference)';

it.each([
  ["Home's links", PUBLIC_SHEETS.home, ':is(.enter, .work):is(:active, :has([data-pending]))', 'scale'],
  ["the missing page's", PUBLIC_SHEETS.status, ".actions > :is(:active, [aria-busy='true'], :has([data-pending]))", 'scale'],
  ["a photograph's arrows", 'styles/glass.css', "[data-glass='control']:not([aria-disabled='true']):active", 'scale'],
])('%s give by the one depth', (_, file, selector, prop) => {
  expect(value(file, selector, prop, MOTION)).toBe('var(--press-scale)');
});

it("the slideshow's buttons do too", () => {
  expect(value(PUBLIC_SHEETS.controls, '.button:active', 'transform', MOTION)).toBe('scale(var(--press-scale))');
});
