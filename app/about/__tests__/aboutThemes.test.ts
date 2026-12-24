// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type Declaration, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { ABOUT_THEMES_CSS } from '../aboutThemes';

// About in each theme (spec §5, R2-P1-2, P3-3; Black from the OLED spec's round 2), from the stylesheet AboutPage hoists: every text pair at
// 4.5:1 and the link rule at 3:1 on the paper, and the caption on what sits under it. Dark takes the shell's own tokens.

/** Dark's tokens are the shell's, in styles/tokens.css: the value behind a `var(--gah-*)`. */
const SHELL_CSS = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../../../styles/tokens.css', import.meta.url)), 'utf8'));
function shellToken(name: string) {
  let value: string | undefined;
  SHELL_CSS.walkDecls(name, (decl) => {
    if ((decl.parent as Rule).parent?.type === 'root') value = decl.value;
  });
  return value;
}
const shellValue = (value: string) => {
  const name = /^var\((--gah-[a-z-]+)\)$/.exec(value)?.[1];
  return name ? shellToken(name)! : value;
};

function themeTokens(theme: string) {
  const found: Record<string, string> = {};
  postcss.parse(ABOUT_THEMES_CSS).walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selectors.some((selector) => selector.includes(`[data-theme=${theme}]`))) rule.walkDecls((decl: Declaration) => void (found[decl.prop] = theme === 'dark' && decl.prop.startsWith('--lts-') ? shellValue(decl.value) : decl.value));
  });
  return found;
}

/** The site's own ground for a theme, in styles/themes.css. */
const THEMES_CSS = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../../../styles/themes.css', import.meta.url)), 'utf8'));
function siteGround(theme: string) {
  if (theme === 'dark') return shellToken('--gah-ground');
  let ground: string | undefined;
  THEMES_CSS.walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selector === `html[data-theme='${theme}']`) rule.walkDecls('--gah-ground', (decl) => void (ground = decl.value));
  });
  return ground;
}

type Rgba = [number, number, number, number];
function rgba(color: string): Rgba {
  if (color === 'transparent') return [0, 0, 0, 0];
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
const over = (top: string, under: Rgba): Rgba => {
  const [r, g, b, a] = rgba(top);
  return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a), 1];
};
const luminance = ([r, g, b]: number[]) =>
  [r, g, b].map((channel) => (channel / 255 <= 0.03928 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/** The near-black ground inside the portrait's frame, under the caption band (about.module.css's --about-frame-ground). */
const FRAME_GROUND = rgba('#101311');

/** The name panel's lit paper, where the portrait would be, for a theme with no --lts-plate (about.module.css's .fallback). */
const PANEL = '#ecdfbf';

describe('About in each theme', () => {
  it("paints Dark with the shell's own dark: its ground and nav glass, no paper, no ribs, and the caption on the mat", () => {
    const t = themeTokens('dark');
    expect([t['--lts-paper'], t['--lts-glass']]).toEqual([shellToken('--gah-ground'), shellToken('--gah-glass')]);
    expect([t['--lts-ribs'], t['--lts-shadow']]).toEqual(['none', 'none']);
    expect([t['--lts-frame-ground'], t['--lts-caption-bg'], t['--lts-plate']]).toEqual(Array(3).fill(t['--lts-frame']));
  });

  it("keeps Dark's name and alias at 4.5:1 on the panel that stands in for a missing portrait", () => {
    const t = themeTokens('dark');
    const panel = rgba(t['--lts-plate']);
    expect(contrast(over(t['--lts-ink'], panel), panel), 'name').toBeGreaterThanOrEqual(4.5);
    expect(contrast(over(t['--lts-ink-soft'], panel), panel), 'alias').toBeGreaterThanOrEqual(4.5);
  });

  it.each(['dark', 'light', 'bright', 'black'])('%s reads: ink and ink soft at 4.5:1 and the link rule at 3:1 on its paper, the caption at 4.5:1 on its band', (theme) => {
    const t = themeTokens(theme);
    const paper = rgba(t['--lts-paper']);
    expect(contrast(over(t['--lts-ink'], paper), paper), 'ink').toBeGreaterThanOrEqual(4.5);
    expect(contrast(over(t['--lts-ink-soft'], paper), paper), 'ink soft').toBeGreaterThanOrEqual(4.5);
    // Black draws no rule round a link at rest; the brand's line lights it on hover and focus.
    if (theme !== 'black') expect(contrast(over(t['--lts-link-rule'], paper), paper), 'link rule').toBeGreaterThanOrEqual(3);
    // The nav's edge, the strong rule, still reads where it's drawn.
    expect(contrast(over(t['--lts-rule-strong'], paper), paper), 'strong rule').toBeGreaterThanOrEqual(3);
    // Black puts the frame's ground on its own black (--lts-frame-ground, which about.module.css reads).
    const band = over(t['--lts-caption-bg'], t['--lts-frame-ground'] ? rgba(t['--lts-frame-ground']) : FRAME_GROUND);
    expect(contrast(over(t['--lts-caption-ink'], band), band), 'caption').toBeGreaterThanOrEqual(4.5);
    // The body's ground under the page is the theme's own ground, which is the paper.
    expect(t['--gah-about-ground']).toBe('var(--gah-ground)');
    expect(rgba(siteGround(theme)!)).toEqual(paper);
  });

  it.each(['light', 'bright', 'black'])('%s keeps the name and alias at 4.5:1 on the panel that stands in for a missing portrait', (theme) => {
    const t = themeTokens(theme);
    const panel = rgba(t['--lts-plate'] ?? PANEL);
    expect(contrast(over(t['--lts-ink'], panel), panel), 'name').toBeGreaterThanOrEqual(4.5);
    expect(contrast(over(t['--lts-ink-soft'], panel), panel), 'alias').toBeGreaterThanOrEqual(4.5);
  });

  it('puts Black on the screen\'s black: no paper, no ribs, no mat, no shadow, and the caption on the black', () => {
    const t = themeTokens('black');
    expect([t['--lts-paper'], t['--lts-frame'], t['--lts-frame-ground']]).toEqual(['#000', '#000', '#000']);
    expect(siteGround('black')).toBe('#000000');
    expect([t['--lts-ribs'], t['--lts-shadow'], t['--lts-caption-bg']]).toEqual(['none', 'none', 'transparent']);
  });

  it('draws no line in Black: no hairline under the nav (C2-5), and no box or resting glow round a link', () => {
    const t = themeTokens('black');
    // --lts-rule's only reader is the About nav's bottom edge (SiteNav.module.css).
    expect([t['--lts-rule'], t['--lts-link-rule'], t['--about-glow-rest']]).toEqual(['transparent', 'transparent', '0']);
  });

  it('starts the name at the photo\'s edge in every theme, and the links at the statement\'s only where no box holds them', () => {
    const about = fs.readFileSync(fileURLToPath(new URL('../about.module.css', import.meta.url)), 'utf8');
    expect(/\n\.caption \{[^}]*?\n {2}padding: ([^;]+);/.exec(about)?.[1]).toBe('0.5rem 0');
    expect(themeTokens('black')['--lts-links-flush']).toBe('1');
    for (const theme of ['light', 'bright']) expect(themeTokens(theme)['--lts-links-flush'], theme).toBeUndefined();
  });

  it.each(['light', 'bright'])("puts %s's caption on the mat under the print (P3-3), not on a band", (theme) => {
    const t = themeTokens(theme);
    expect(t['--lts-caption-bg']).toBe(t['--lts-frame']);
  });
});
