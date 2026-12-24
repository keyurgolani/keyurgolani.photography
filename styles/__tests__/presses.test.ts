// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

const MOTION = '(prefers-reduced-motion: no-preference)';

// On a phone the press is the only answer there is.
describe('a press', () => {
  it.each([
    ["a photograph's Close, Zoom, Retry and details", PUBLIC_SHEETS.viewer, ".control:not([aria-disabled='true']):active"],
    ['Show more', PUBLIC_SHEETS.series, ".moreButton:not([aria-disabled='true']):active"],
    ['the theme button', 'styles/themes.css', '.theme-menu-button:active .theme-menu-swatch'],
  ])('%s gives', (_, file, selector) => {
    expect(value(file, selector, 'scale', MOTION)).toBe('var(--press-scale)');
  });

  it.each([
    ["Work's foot", PUBLIC_SHEETS.work, '.footLink:is(:active, :has([data-pending]))'],
    ["About's foot", PUBLIC_SHEETS.about, '.footLink:is(:active, :has([data-pending]))'],
    ['All bodies of work on a series', PUBLIC_SHEETS.series, '.allWork:is(:active, :has([data-pending]))'],
  ])('%s, a link, thickens its line', (_, file, selector) => {
    expect(value(file, selector, 'text-decoration-thickness')).toBe('2px');
  });
});
