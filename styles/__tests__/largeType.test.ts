// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

const TOKENS = fs.readFileSync('styles/tokens.css', 'utf8');
const BIG = '(min-width: 120rem)';

describe.each([['Work', PUBLIC_SHEETS.work], ['a series', PUBLIC_SHEETS.series]])('on a big monitor, the words of %s', (_, file) => {
  it.each(['--gah-type-title', '--gah-type-statement', '--gah-type-ui', '--gah-type-label'])("grow %s from the size it stops at, so nothing jumps on the way", (token) => {
    const [, floor, vw] = /^clamp\(([\d.]+)rem, ([\d.]+)vw, [\d.]+rem\)$/.exec(value(file, '.page', token, BIG)!)!;
    expect(floor).toBe(new RegExp(`${token}: (?:clamp\\(.*, )?([\\d.]+)rem\\)?;`).exec(TOKENS)![1]);
    expect(Math.abs((Number(vw) / 100) * 1920 - Number(floor) * 16)).toBeLessThan(1);
  });

  it('take the steps Home takes', () => {
    for (const token of ['--gah-type-statement', '--gah-type-ui']) {
      expect(value(file, '.page', token, BIG)).toBe(value('components/home/HomeChrome.module.css', '.story', token, BIG));
    }
  });
});
