// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { LONE_ICON, WORD_ICON } from '../../components/iconSizes';
import { value } from '../../test/helpers/publicSheets';

// With larger text a cross or an arrow in px stayed a speck beside its word.
it('every icon grows with the text', () => {
  for (const { size } of [LONE_ICON, WORD_ICON]) expect(size).toMatch(/rem$/);
  const files = fs.readdirSync('components', { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx') && !/__tests__|curation/.test(file));
  for (const file of files) expect(fs.readFileSync(path.join('components', file), 'utf8'), file).not.toMatch(/ size=\{\d/);
  expect(value('styles/themes.css', '.theme-menu-swatch', 'width')).toContain('1.25rem');
  expect(value('styles/theme-menu-popover.css', '.theme-menu-preview', 'width')).toBe('2.75rem');
});
