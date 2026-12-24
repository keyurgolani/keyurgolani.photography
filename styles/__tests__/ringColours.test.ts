// @vitest-environment node
import fs from 'node:fs';
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS } from '../../test/helpers/publicSheets';

// Each theme has its own ring (styles/themes.css), so the keyboard's place looks the same on every page.
it.each(Object.entries(PUBLIC_SHEETS))('%s takes its focus ring from the theme', (_, file) => {
  expect(fs.readFileSync(file, 'utf8')).not.toMatch(/--focus-ring-(light|dark):/);
});
