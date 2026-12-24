// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type Declaration, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

// The Viewer in each theme (spec §3 and §5, R2-P1-1), from StoryViewer.module.css itself: Dark sets nothing and
// falls back to today's values, the other three each set their whole room, and every text and control pair reads.

const CSS = fs.readFileSync(fileURLToPath(new URL('../StoryViewer.module.css', import.meta.url)), 'utf8');
const SURFACE = fs.readFileSync(fileURLToPath(new URL('../../../styles/surfaces/chromatic-chapters.css', import.meta.url)), 'utf8');
const THEMES_CSS = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../../../styles/themes.css', import.meta.url)), 'utf8'));
const TOKENS_CSS = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../../../styles/tokens.css', import.meta.url)), 'utf8'));
const root = postcss.parse(CSS);

/** The theme's tokens, which the Viewer's blocks alias: styles/tokens.css's, and its own over them in styles/themes.css. */
function siteTokens(theme: string) {
  const found: Record<string, string> = {};
  TOKENS_CSS.walkRules(':root', (rule: Rule) => {
    if (rule.parent?.type === 'root') rule.walkDecls((decl: Declaration) => void (found[decl.prop] = decl.value));
  });
  THEMES_CSS.walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selector === `html[data-theme='${theme}']`) rule.walkDecls((decl: Declaration) => void (found[decl.prop] = decl.value));
  });
  return found;
}

/** A token's value with every var() resolved, from the Viewer's tokens and then the site's. */
function resolve(value: string, ...scopes: Record<string, string>[]): string {
  return value.replace(/var\((--[a-z0-9-]+)\)/g, (_, name: string) => {
    const found = scopes.find((scope) => scope[name] !== undefined)?.[name];
    if (found === undefined) throw new Error(`${name} is unset`);
    return resolve(found, ...scopes);
  });
}

/** Every custom property the Viewer has in a theme: the surface's own, then what the theme's rules declare over them. */
function tokens(theme: string, scope: '.viewer') {
  const found: Record<string, string> = {};
  postcss.parse(SURFACE).walkDecls((decl) => void (found[decl.prop] = decl.value));
  root.walkRules((rule: Rule) => {
    const mine = rule.selectors.some((selector) => selector.includes(`[data-theme='${theme}']`) && selector.endsWith(` ${scope}`));
    if (mine) rule.walkDecls((decl: Declaration) => void (found[decl.prop] = decl.value));
  });
  return found;
}

/** A declaration's value on a selector, outside any at-rule. */
function value(selector: string, prop: string) {
  let found: string | undefined;
  root.walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selectors.includes(selector)) rule.walkDecls(prop, (decl) => void (found = decl.value));
  });
  return found;
}

function rgba(color: string): [number, number, number, number] {
  // #rgb, #rgba, #rrggbb and #rrggbbaa.
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex;
    const [r, g, b, a = 255] = (full.match(/../g) ?? []).map((pair) => parseInt(pair, 16));
    return [r, g, b, a / 255];
  }
  const parts = /^rgba?\(([^)]+)\)$/.exec(color)![1].split(/[\s,/]+/).map(Number);
  return [parts[0], parts[1], parts[2], parts[3] ?? 1];
}
const over = (top: string, under: [number, number, number, number]): [number, number, number, number] => {
  const [r, g, b, a] = rgba(top);
  return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a), 1];
};
const luminance = ([r, g, b]: number[]) =>
  [r, g, b].map((channel) => (channel / 255 <= 0.03928 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const THEMES = ['light', 'bright'] as const;
const CC = ['--cc-ground', '--cc-ink', '--cc-ink-soft', '--cc-caption-ink', '--cc-label', '--cc-chrome', '--cc-rule', '--cc-rule-strong'];

describe('the Viewer in Dark', () => {
  it('has no rule of its own and no branch against it, so it is today\'s Viewer', () => {
    expect(CSS).not.toMatch(/data-theme=['"]?dark|:not\(\[data-theme/);
  });

  it("takes the site's own ground, inks and rules, on the backdrop too, and leaves the body's ground alone", () => {
    for (const [name, gah] of [['ground', 'ground'], ['ink', 'ink'], ['ink-soft', 'ink-soft'], ['label', 'label'], ['rule', 'rule'], ['rule-strong', 'rule-strong']]) {
      expect(SURFACE).toContain(`--cc-${name}: var(--gah-${gah});`);
    }
    expect(value('.viewer::backdrop', 'background')).toBe('var(--gah-ground)');
    expect(CSS).not.toMatch(/body\)?:has\(\.viewer\)/);
    expect(value('.viewer', 'color-scheme')).toBe('var(--gah-color-scheme, dark)');
    expect(value('.image', 'outline')).toBe('var(--gah-viewer-image-outline, 1px solid var(--cc-rule))');
    expect(value('.image', 'object-fit')).toBe('var(--gah-viewer-fit, fill)');
    expect(value('.frame', 'box-shadow')).toBe('var(--viewer-surround)');
    expect(value('.caption', 'color')).toBe('var(--cc-caption-ink, inherit)');
    // One plain ground, as in every other theme.
    expect(value('.viewer', 'background')).toBe('var(--cc-ground)');
  });
});

describe('the Viewer in Black (OLED)', () => {
  const site = siteTokens('black');
  const viewer = Object.fromEntries(Object.entries(tokens('black', '.viewer')).map(([name, set]) => [name, resolve(set, tokens('black', '.viewer'), site)]));

  it("is the print alone on the screen's black: no bands, solid black bars, no rules, no mat, a bare print", () => {
    expect([viewer['--cc-ground'], viewer['--cc-chrome']]).toEqual(['#000000', '#000000']);
    expect(viewer['--cc-rule']).toBe('transparent');
    expect(viewer['--gah-surround-lg'], 'no mat').toBeUndefined();
    expect(viewer['--gah-room-lg'], 'no room for one').toBeUndefined();
    expect(viewer['--gah-viewer-image-outline'], 'a transparent hairline, for forced colours').toBe('1px solid transparent');
    // A stale record ratio letterboxes on the black, where the bars are invisible, instead of stretching (L3').
    expect(viewer['--gah-viewer-fit']).toBe('contain');
    // Its own ground, ink, label and strong rule are the site's Black, aliased.
    for (const [name, gah] of [['--cc-ground', '--gah-ground'], ['--cc-ink', '--gah-ink'], ['--cc-label', '--gah-label'], ['--cc-rule-strong', '--gah-rule-strong']]) {
      expect(viewer[name], name).toBe(resolve(site[gah], site));
    }
  });

  it("keeps a missing photograph's edge", () => {
    expect(value(":global(html[data-theme='black']) .missing", 'box-shadow')).toBe('inset 0 0 0 1px var(--cc-rule-strong)');
  });

  it('reads: every text pair at 4.5:1 and the control edge at 3:1 on its black', () => {
    const ground = rgba(viewer['--cc-ground']);
    for (const [ink, min] of [['--cc-ink', 4.5], ['--cc-ink-soft', 4.5], ['--cc-caption-ink', 4.5], ['--cc-label', 4.5], ['--cc-rule-strong', 3]] as const) {
      expect(contrast(over(viewer[ink], ground), ground), ink).toBeGreaterThanOrEqual(min);
    }
  });
});

it.each(['dark', 'black', ...THEMES])('an arrow with nowhere to go still reads, at 3:1, in %s', (theme) => {
  const share = /^color-mix\(in srgb, var\(--cc-label\) (\d+)%, transparent\)$/.exec(value(".step[aria-disabled='true']", 'color') ?? '')?.[1];
  const site = siteTokens(theme);
  const ground = rgba(site['--gah-ground']);
  const [r, g, b, a] = rgba(resolve('var(--gah-label)', site));
  expect(contrast(over(`rgba(${r}, ${g}, ${b}, ${(a * Number(share)) / 100})`, ground), ground)).toBeGreaterThanOrEqual(3);
});

describe.each(THEMES)('the Viewer in %s', (theme) => {
  const viewer = tokens(theme, '.viewer');

  it('sets its whole room: no bands, its own inks, a solid panel, a matted print and no hairline', () => {
    for (const name of CC) expect(viewer[name], name).toBeDefined();
    // A transparent hairline, which forced colours paint in a system colour once they drop the surround.
    expect(viewer['--gah-viewer-image-outline']).toBe('1px solid transparent');
    expect(viewer['--gah-viewer-fit']).toBe('contain');
    expect(viewer['--gah-surround-lg']).toBeDefined();
    const site = siteTokens(theme);
    expect(rgba(resolve(viewer['--cc-chrome'], viewer, site))[3], 'the bars are solid').toBe(1);
    // The body's and the modal's backdrop's too.
    expect(resolve(viewer['--cc-ground'], viewer, site)).toBe(site['--gah-ground']);
  });

  it("reserves the lg surround's real thickness", () => {
    const spreads = [...viewer['--gah-surround-lg'].matchAll(/0 0 0 (\d+)px/g)].map((match) => Number(match[1]));
    expect(`${Math.max(...spreads)}px`).toBe(viewer['--gah-room-lg']);
  });

  it('reads: every text pair at 4.5:1 and the control edge at 3:1, on the ground and on the bars', () => {
    const site = siteTokens(theme);
    const token = (name: string) => resolve(viewer[name], viewer, site);
    const ground = rgba(token('--cc-ground'));
    const chrome = over(token('--cc-chrome'), ground);
    for (const [ink, on, min] of [
      ['--cc-ink', chrome, 4.5],
      ['--cc-ink-soft', chrome, 4.5],
      // The caption sits in the reading area, on the bars' panel.
      ['--cc-caption-ink', chrome, 4.5],
      ['--cc-label', chrome, 4.5],
      ['--cc-label', ground, 4.5],
      ['--cc-rule-strong', ground, 3],
      // The technical toggle's outline, in the reading area.
      ['--cc-rule-strong', chrome, 3],
    ] as const) {
      expect(contrast(over(token(ink), on), on), `${ink} in ${theme}`).toBeGreaterThanOrEqual(min);
    }
  });
});
