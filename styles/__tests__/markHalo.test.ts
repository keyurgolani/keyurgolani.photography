// @vitest-environment node
import fs from 'node:fs';
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

it('KG has its soft halo under the pointer alone: under the keyboard ring it stained the band inside it', () => {
  const nav = fs.readFileSync(PUBLIC_SHEETS.nav, 'utf8');
  expect(value(PUBLIC_SHEETS.nav, '.wordmark:hover .monogram', 'box-shadow', '(hover: hover) and (pointer: fine)')).toMatch(/^0 0 0 5px /);
  expect(value(PUBLIC_SHEETS.nav, '.wordmark:focus-visible .monogram', 'box-shadow')).toBe('none');
  // Pointed at as well, focus has the last word.
  expect(nav.indexOf('.wordmark:focus-visible .monogram')).toBeGreaterThan(nav.indexOf('.wordmark:hover .monogram'));
});
