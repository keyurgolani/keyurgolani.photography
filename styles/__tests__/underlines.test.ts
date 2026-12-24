// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHEETS, value } from '../../test/helpers/publicSheets';

const HOVER = '(hover: hover) and (pointer: fine)';

describe('underlines', () => {
  it.each([
    ["a series' name on Work", PUBLIC_SHEETS.work, '.link', '.entry:hover .link'],
    ["a photograph's title", PUBLIC_SHEETS.series, '.entryTitle', '.entry:hover + .caption .entryTitle'],
    ["the next series' name", PUBLIC_SHEETS.series, '.nextTitle', '.nextLink:hover .nextTitle'],
  ])('%s, pointed at, eases its line in', (_, file, title, pointed) => {
    expect(value(file, title, 'text-decoration')).toBe('underline 1px transparent');
    expect(value(file, title, 'text-underline-offset')).toBe('0.2em');
    expect(value(file, title, 'transition')).toBe('text-decoration-color var(--motion-fast) var(--ease-standard)');
    expect(value(file, pointed, 'text-decoration-color', HOVER)).toBe('currentColor');
  });

  it("a series' name on Work keeps its line on the link, whose own ink Safari gives a line set outside it", () => {
    expect(value(PUBLIC_SHEETS.work, '.seriesTitle', 'text-decoration')).toBeUndefined();
  });

  it.each([
    ["Work's foot", PUBLIC_SHEETS.work, '.footLink'],
    ["About's foot", PUBLIC_SHEETS.about, '.footLink'],
    ['All bodies of work on a series', PUBLIC_SHEETS.series, '.allWork'],
  ])('%s, a link, lowers its line', (_, file, link) => {
    expect(value(file, link, 'text-underline-offset')).toBe('0.2em');
    expect(value(file, link, 'transition')).toBe('text-underline-offset var(--motion-fast) var(--ease-standard)');
    expect(value(file, `${link}:hover`, 'text-underline-offset', HOVER)).toBe('0.4em');
  });
});
