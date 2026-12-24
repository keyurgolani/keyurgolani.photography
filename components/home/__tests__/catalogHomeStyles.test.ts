// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Container, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

// #4's All bodies of work (v2.0.0 B7's CI fix), from CatalogHome.module.css itself. At default text it sits beside
// Enter the series rather than under it, so the story is no taller than next's: under it on a phone, the copy rose 52 px
// and Dark's fixed phone wash, which stays today's, left the title at 4.03:1 over a white photograph on Pixel 7.

const CSS = fs.readFileSync(fileURLToPath(new URL('../CatalogHome.module.css', import.meta.url)), 'utf8');
const sheet = postcss.parse(CSS);

/** The declarations on `selector` directly inside `container`, with `!important` kept on the value. */
function declarations(container: Container, selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  container.each((node) => {
    if (node.type === 'rule' && (node as Rule).selectors.includes(selector)) {
      (node as Rule).walkDecls((decl) => void (found[decl.prop] = decl.important ? `${decl.value} !important` : decl.value));
    }
  });
  return found;
}

/** The at-rule `name` with `params` directly inside `container`. */
function atRule(container: Container, name: string, params: string): AtRule | undefined {
  let found: AtRule | undefined;
  container.each((node) => {
    if (node.type === 'atrule' && (node as AtRule).name === name && (node as AtRule).params === params) found = node as AtRule;
  });
  return found;
}

const px = (value: string) => {
  const match = /^(-?[\d.]+)(px|rem)$/.exec(value.trim());
  if (!match) throw new Error(`not a length: ${value}`);
  return parseFloat(match[1]) * (match[2] === 'rem' ? 16 : 1);
};

const ROW = '(min-width: 22.5rem)';
/** Beside Enter only where Enter is: the empty state's link has no Enter to sit beside, so it stays under the heading. */
const WORK = ':global(main:not([data-text-enlarged])) .enter + .work';

describe('All bodies of work beside Enter the series', () => {
  const enter = declarations(sheet, '.enter');
  const work = declarations(sheet, '.work');
  const row = atRule(sheet, 'media', ROW)!;

  it('keeps both a full 44 px target, stacked 0.5rem apart on the narrowest screens', () => {
    expect(enter['min-height']).toBe('44px');
    expect(work['min-height']).toBe('44px');
    expect(work['margin-top']).toBe('0.5rem');
    expect(declarations(sheet, '.story > :not(.enter)')['grid-column']).toBe('1 / -1');
  });

  it('shares its row from 360 px up, a desktop included, at default text, and adds no height to the story', () => {
    expect(px('22.5rem')).toBe(360);
    // On Enter's row, foot to foot, with no margin above to make the row taller.
    expect(declarations(row, WORK)).toEqual({ 'grid-column': '2', 'align-self': 'end', margin: '0 0 0 0.5rem' });
  });

  it("moves only the link that follows Enter the series at default text, so the empty state's stays under its heading, and enlarged text's under Enter", () => {
    const selectors: string[] = [];
    row.walkRules((rule: Rule) => void selectors.push(...rule.selectors));
    expect(selectors).toEqual([WORK]);
  });

  it('leaves each piece of the story its own child, so each fades alone and its glass sees the photograph', () => {
    // The first column is Enter's width: what spans the flexible one never widens it.
    expect(declarations(sheet, '.story')).toMatchObject({ display: 'grid', 'grid-template-columns': 'auto minmax(0, 1fr)' });
  });
});

describe('the failure notice on a large screen', () => {
  const large = atRule(sheet, 'media', '(min-width: 64rem) and (min-height: 40rem)')!;
  const on = (selector: string) => declarations(large, `:global(main:not([data-text-enlarged])) ${selector}`);

  it('takes no height from the row, so the title and links across the screen stay put', () => {
    expect(on('.failureActions')).toMatchObject({ position: 'absolute', bottom: '100%' });
    expect(on('.failure[data-failed]').position).toBe('absolute');
    // Out of flow, it no longer keeps the empty line's gap, so the padding does.
    expect(on('.sequence:has(.failure[data-failed])')['padding-top']).toBe(declarations(sheet, '.sequence').gap);
  });

  it('keeps the note clear above Retry and Skip', () => {
    expect(on('.failure[data-failed]').bottom).toBe(`calc(100% + ${declarations(sheet, '.action')['min-height']} + 0.5rem)`);
  });
});

describe('the failure notice on a phone held sideways', () => {
  const FAILED = ':global(main:not([data-text-enlarged])) .sequence:has(.failure[data-failed])';

  it('stands in a row with its actions and the controls, never in a stack taller than the screen', () => {
    expect(declarations(atRule(sheet, 'media', '(max-height: 30rem)')!, FAILED)['flex-flow']).toBe('wrap');
  });

  it('folds a long note, not the row, where the row fits', () => {
    const wide = atRule(sheet, 'media', '(min-width: 46rem) and (max-height: 30rem)')!;
    expect(declarations(wide, FAILED)['flex-wrap']).toBe('nowrap');
    expect(declarations(wide, ':global(main:not([data-text-enlarged])) .sequence > :not(.failure)').flex).toBe('none');
  });

  it("takes the statement's place on the smallest, only while it shows", () => {
    const small = atRule(sheet, 'media', '(max-width: 45.99rem) and (max-height: 24rem)')!;
    expect(small.nodes!.map((rule) => (rule as Rule).selector)).toEqual([':global(main:not([data-text-enlarged])):has(.failure[data-failed]) :is(.statement, :global([data-home-badge]))']);
  });
});

// Dark's phone wash, from HomeChrome.module.css. From 380 px it's today's fixed wash at default text on a taller stage,
// pixel for pixel (Dark parity). Under 380 px that wash left the title at 4.319:1 over a white photograph at 360 px, so there it
// follows the copy at every text size, as it does at enlarged text everywhere on a phone.
const CHROME = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../HomeChrome.module.css', import.meta.url)), 'utf8'));

const DARK = ":global(html[data-theme='dark'])";
const TODAY = 'linear-gradient(0deg, rgb(8 10 9 / 0.92) 0%, rgb(8 10 9 / 0.28) 66%, rgb(8 10 9 / 0.12) 100%)';

/** Where the phone's wash paints: the title's panel takes over everywhere else. */
const UPRIGHT = '(max-width: 39.99rem) and (orientation: portrait), (max-width: 29.99rem)';

describe('the wash and the panel behind the title', () => {
  it('leave no screen without one: the panel shows wherever the upright phone’s wash does not', () => {
    expect(atRule(CHROME, 'media', UPRIGHT)).toBeDefined();
    const panel = atRule(sheet, 'media', '(min-width: 40rem), (min-width: 30rem) and (orientation: landscape)')!;
    expect(declarations(panel, '.panel').display).toBe('block');
    expect(declarations(sheet, '.panel').display).toBe('none');
  });

  it('leave the rest of the photograph clear in every theme: no wash at all where the panel shows', () => {
    const washes: string[] = [];
    CHROME.each((node) => {
      if (node.type === 'rule' && (node as Rule).selector.endsWith('.vignette')) (node as Rule).walkDecls(/^background/, (decl) => void washes.push(decl.value));
    });
    expect(washes).toEqual([]);
  });

  it('hold the soft ink at 4.5:1 over a white photograph on the shade alone, in Dark and in Black', () => {
    const panel = atRule(sheet, 'media', '(min-width: 40rem), (min-width: 30rem) and (orientation: landscape)')!;
    const alpha = Number(/--gah-panel-alpha, ([\d.]+)\)/.exec(declarations(panel, '.panel::before').background)![1]);
    const lum = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
    for (const scrim of [9, 0]) {
      const ground = scrim * alpha + 255 * (1 - alpha);
      // Dark's soft ink: --gah-ink at 0.76 (styles/tokens.css).
      const ink = 245 * 0.76 + ground * 0.24;
      expect((lum(ink) + 0.05) / (lum(ground) + 0.05)).toBeGreaterThan(4.5);
    }
  });
});

describe("the title on a wide screen", () => {
  it("keeps its own width where that's one line, and only the statement makes room for the portrait", () => {
    const wide = atRule(sheet, 'media', '(min-width: 85rem)')!;
    expect(declarations(wide, '.copy[data-badge-lane]')['--copy-lane']).toContain('var(--badge-lane)');
    expect(declarations(wide, '.copy[data-badge-lane]:not([data-one-line])')['max-width']).toBe('var(--copy-lane)');
    expect(declarations(wide, '.copy[data-one-line] .statement')['max-width']).toBe('min(39ch, var(--copy-lane, 39ch))');
  });
});

/** Every top-level `@media (max-width: …)` query's width in px. */
const maxWidths = () => {
  const found: { query: AtRule; px: number }[] = [];
  CHROME.each((node) => {
    const match = node.type === 'atrule' && (node as AtRule).name === 'media' && /^\(max-width: ([\d.]+(?:px|rem))\)$/.exec((node as AtRule).params);
    if (match) found.push({ query: node as AtRule, px: px(match[1]) });
  });
  return found;
};

describe("Dark's phone wash under 380 px", () => {
  const phone = atRule(CHROME, 'media', UPRIGHT)!;
  const enlarged = declarations(phone, `${DARK} .root[data-text-enlarged] .vignette`);
  const narrow = maxWidths().filter(({ px: width }) => width >= 379 && width < 380);

  it("keeps today's fixed wash on a phone from 380 px", () => {
    expect(declarations(phone, '.vignette').background).toBe(TODAY);
  });

  it('follows the copy below 380 px at default text, as at enlarged text', () => {
    expect(narrow, 'one query for 379 px and under').toHaveLength(1);
    const wash = declarations(narrow[0].query, `${DARK} .vignette`);
    expect(enlarged['--home-hold-at']).toBe('calc(100% - var(--home-copy-top, 66%) + 1.5rem)');
    expect(wash['--home-hold-at']).toBe(enlarged['--home-hold-at']);
    expect(wash.background).toBe(enlarged.background);
    // At 0.86 up to the copy's top, and a step past it.
    expect(wash.background).toMatch(/rgb\(8 10 9 \/ 0\.86\) var\(--home-hold-at\)/);
  });

  it('touches only Dark there', () => {
    const selectors: string[] = [];
    narrow[0]?.query.walkRules((rule: Rule) => void selectors.push(...rule.selectors));
    expect(selectors).toEqual([`${DARK} .vignette`]);
  });
});

// From 380 px Dark's fixed wash is set in percentages of the stage, so on a short stage (an iPhone in Safari with its
// toolbars showing), with reduced motion's hint lifting the copy, or under a one-line title, the title or the statement
// sat where it has thinned. HeroReveal says so on Home's root (data-copy-high, badgePlace.ts's copyAboveDarkWash()),
// and there Dark's wash follows the copy. Everywhere else Dark keeps today's wash.
describe("Dark's phone wash on a short stage", () => {
  const phone = atRule(CHROME, 'media', UPRIGHT)!;
  const enlarged = declarations(phone, `${DARK} .root[data-text-enlarged] .vignette`);

  it('follows the copy where the copy sits above the fixed wash, as at enlarged text', () => {
    const high = declarations(phone, `${DARK} .root[data-copy-high] .vignette`);
    expect(high['--home-hold-at']).toBe(enlarged['--home-hold-at']);
    expect(high.background).toBe(enlarged.background);
    expect(high.background).toMatch(/rgb\(8 10 9 \/ 0\.86\) var\(--home-hold-at\)/);
  });

  it("is the same rule as enlarged text's, so the two never differ", () => {
    const rules: Rule[] = [];
    phone.walkRules((rule: Rule) => void (rule.selectors.some((selector) => selector.includes('[data-copy-high]')) && rules.push(rule)));
    expect(rules).toHaveLength(1);
    expect(rules[0].selectors).toEqual([`${DARK} .root[data-text-enlarged] .vignette`, `${DARK} .root[data-copy-high] .vignette`]);
  });
});

describe('the shade behind the title', () => {
  // Whichever screens the panel shows on.
  let panel!: Container;
  sheet.walkRules('.panel::before', (rule) => void (panel ??= rule.parent as Container));

  it('fades all round, out of a box that stays as it was, which the portrait keeps clear of', () => {
    expect(declarations(panel, '.panel').inset).toMatch(/^-3rem calc\(-1 \* var\(--panel-fade\)\) -1\.5rem /);
    expect(declarations(panel, '.panel').background).toBeUndefined();
    expect(declarations(panel, '.panel::before').filter).toMatch(/^blur\(/);
    // Nothing of it past the 16 px the portrait keeps, nor over a theme's margin on the left.
    expect(declarations(panel, '.panel')['clip-path']).toMatch(/^inset\(\S+ -1rem \S+ 0\)$/);
  });

  it('stops at the menu, however high large text lifts the title', () => {
    const copy = declarations(sheet, '.copy');
    // The box runs from the story's top to the words at its foot, and the panel starts at them.
    expect(declarations(sheet, '.story')['grid-template-rows']).toBe('1fr');
    expect(copy).toMatchObject({ display: 'grid', 'align-self': 'stretch', 'align-content': 'end' });
    expect(declarations(panel, '.panel')['grid-row-start']).toBe('1');
    // Cut the story's own padding above the box, which is the menu's foot, and on no other side.
    const [top] = declarations(sheet, '.story').padding.split(' ');
    expect(copy['clip-path']).toBe(`inset(-${top} -100vmax -100vmax)`);
    // With no series the heading is the story's own child, and stands at the foot too.
    expect(declarations(sheet, '.title')['align-self']).toBe('end');
  });

  it('passes under Enter the series, not over it', () => {
    expect(declarations(sheet, '.enter').position).toBe('relative');
  });
});

describe('the shade behind the title', () => {
  // Whichever screens the panel shows on.
  let panel!: Container;
  sheet.walkRules('.panel::before', (rule) => void (panel ??= rule.parent as Container));

  it('fades all round, out of a box that stays as it was, which the portrait keeps clear of', () => {
    expect(declarations(panel, '.panel').inset).toMatch(/^-3rem calc\(-1 \* var\(--panel-fade\)\) -1\.5rem /);
    expect(declarations(panel, '.panel').background).toBeUndefined();
    expect(declarations(panel, '.panel::before').filter).toMatch(/^blur\(/);
    // Nothing of it past the 16 px the portrait keeps, nor over a theme's margin on the left.
    expect(declarations(panel, '.panel')['clip-path']).toMatch(/^inset\(\S+ -1rem \S+ 0\)$/);
  });

  it('passes under Enter the series, not over it', () => {
    expect(declarations(sheet, '.enter').position).toBe('relative');
  });
});
