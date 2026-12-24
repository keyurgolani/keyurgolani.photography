// @vitest-environment node
import fs from 'node:fs';
import { expect, it } from 'vitest';
import { PUBLIC_SHEETS } from '../../test/helpers/publicSheets';

// Every size of the sans is a step the tokens name, so two pages never miss each other by a pixel.
it.each(Object.values(PUBLIC_SHEETS))('%s writes no text size of its own', (file) => {
  const written = [...fs.readFileSync(file, 'utf8').matchAll(/font-size: ([\d.]+(?:rem|px|em));/g)].map((match) => match[1]);
  expect(written).toEqual([]);
});
