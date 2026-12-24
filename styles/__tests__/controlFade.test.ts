// @vitest-environment node
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

const MOTION = '(prefers-reduced-motion: no-preference)';

it('a button fades its fill, its words and its edge alike', () => {
  const fade = value('styles/tokens.css', ':root', '--control-fade');
  for (const part of ['background-color', 'color', 'border-color']) expect(fade?.split(', ')).toContain(`${part} var(--motion-fast) var(--ease-standard)`);
});

it.each([
  ['Enter the series', PUBLIC_SHEETS.home, '.enter', MOTION],
  ['All bodies of work on Home', PUBLIC_SHEETS.home, '.work', MOTION],
  ['Show more', PUBLIC_SHEETS.series, '.moreButton', undefined],
  ["a photograph's Close and Zoom", PUBLIC_SHEETS.viewer, '.control', undefined],
  ["the missing page's", PUBLIC_SHEETS.status, '.actions > a', undefined],
])('%s takes that fade', (_, file, selector, media) => {
  expect(value(file, selector, 'transition', media)).toMatch(/^var\(--control-fade\)/);
});
