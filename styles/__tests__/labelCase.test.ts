// @vitest-environment node
import fs from 'node:fs';
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS } from '../../test/helpers/publicSheets';

// A label reads as it is written, in sentence case, on every page: a small quiet word doesn't need capitals as well.
it.each(Object.values(PUBLIC_SHEETS))('%s sets no words in capitals', (file) => {
  expect(fs.readFileSync(file, 'utf8')).not.toContain('text-transform');
});
