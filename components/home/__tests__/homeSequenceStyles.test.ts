// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { HOME_AUTO_ADVANCE_MS } from '../homePlayback';

// #4's framing (v2.0.0), from HomeSequence.module.css itself: a cover crop is cut on the photograph's focal point,
// a contain one sits whole on the theme's mat, and the sheet keeps no class Home doesn't render (#6 item 17).

const read = (name: string) => fs.readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8');
const CSS = read('HomeSequence.module.css');
const root = postcss.parse(CSS);

/** The declarations on `selector`, outside any at-rule, with `!important` kept on the value. */
function declarations(selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  root.walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selectors.includes(selector)) {
      rule.walkDecls((decl) => void (found[decl.prop] = decl.important ? `${decl.value} !important` : decl.value));
    }
  });
  return found;
}

describe("Home's slide framing", () => {
  it("cuts a cover crop on the photograph's focal point, centred when it has none", () => {
    const image = declarations('.slideImage');
    expect(image['object-fit']).toBe('cover');
    expect(image['object-position']).toBe('var(--focal-x, 50%) var(--focal-y, 50%)');
    // The LQIP under the opening photograph crops where the image will (ResponsivePhoto's --photo-lqip-position).
    expect(declarations('.slide')['--photo-lqip-position']).toBe('var(--focal-x, 50%) var(--focal-y, 50%)');
  });

  it("shows a contain crop whole and centred on the theme's mat, its LQIP inside the print and not across the mat", () => {
    const slide = declarations(".slide[data-crop='contain']");
    expect(slide['--photo-lqip-position']).toBe('center');
    const image = declarations(".slide[data-crop='contain'] .slideImage");
    expect(image['object-fit']).toBe('contain');
    expect(image['object-position']).toBe('center');
    // ResponsivePhoto draws the LQIP as an inline `background-size: cover`, which only `!important` outranks.
    expect(image['background-size']).toBe('contain !important');
    expect(image['background-repeat']).toBe('no-repeat');
    // Once the print has decoded, the LQIP goes: its own shape drifts from the photograph's, so it would show as a strip on
    // the mat around the print (found in review).
    expect(declarations(".slide[data-crop='contain'][data-decoded] .slideImage")['background-image']).toBe('none !important');
    // The mat is the carousel's ground: each theme's --gah-mat-fill (HomeChrome.module.css), Dark's and Black's black.
    expect(declarations('.carousel')['background-color']).toBe('var(--gah-mat-fill, #000)');
    expect(declarations('.slide').background).toBeUndefined();
    expect(declarations('.slide')['background-color']).toBeUndefined();
  });

  it("gives Light and Bright a mat of their own, and leaves Dark's and Black's to the carousel's black", () => {
    const chrome = postcss.parse(read('HomeChrome.module.css'));
    const mat = (theme: string) => {
      let value: string | undefined;
      chrome.walkRules((rule: Rule) => {
        if (rule.selectors.some((selector) => selector === `:global(html[data-theme='${theme}']) .root`)) rule.walkDecls('--gah-mat-fill', (decl) => void (value = decl.value));
      });
      return value;
    };
    expect([mat('light'), mat('bright'), mat('dark'), mat('black')]).toEqual(['#f8f5ee', '#fff', undefined, undefined]);
  });

  it("hangs Bright's photograph in its covers' white mat and black line, the smaller on a phone", () => {
    const found: string[] = [];
    postcss.parse(read('HomeChrome.module.css')).walkRules(":global(html[data-theme='bright']) .root", (rule) => {
      const at = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : '';
      rule.walkDecls('--gah-stage-surround', (decl) => void found.push(`${at} ${decl.value}`.trim()));
    });
    expect(found).toEqual(['var(--gah-surround-md)', '(max-width: 39.99rem) var(--gah-surround-sm)']);
  });
});

describe("Home's stage", () => {
  it("is as tall as Home itself, so a phone's toolbars never cut the photograph's foot", () => {
    expect(declarations('.carousel').height).toBe('var(--gah-stage-size, 100%)');
    const chrome = postcss.parse(read('HomeChrome.module.css'));
    const heights: string[] = [];
    chrome.walkRules('.root', (rule: Rule) => rule.walkDecls('height', (decl) => void heights.push(decl.value)));
    expect(heights).toEqual(['100dvh']);
  });
});

describe("Home's change of photograph", () => {
  const THEMES = ":global(html:not([data-theme='black']))";
  const inMotion: Record<string, Record<string, string>> = {};
  /** An upright phone's, whose photographs are whole and so never cover each other. */
  const WHOLE = '(max-width: 39.99rem) and (orientation: portrait) and (prefers-reduced-motion: no-preference)';
  const whole: string[] = [];
  root.walkRules((rule: Rule) => {
    if (!rule.selector.startsWith(THEMES)) return;
    if ((rule.parent as AtRule).params === WHOLE) return void rule.walkDecls((decl) => void whole.push(`${rule.selector.slice(THEMES.length + 1)} ${decl.prop}: ${decl.value}`));
    expect((rule.parent as AtRule).params, rule.selector).toBe('(prefers-reduced-motion: no-preference)');
    const found: Record<string, string> = (inMotion[rule.selector.slice(THEMES.length + 1)] ??= {});
    rule.walkDecls((decl) => void (found[decl.prop] = decl.value));
  });

  it('fades the next photograph in over the last, which stays whole until it is covered, so the ground never shows', () => {
    expect(inMotion['.slide.active']).toEqual({ 'z-index': '1' });
    // The last one waits out the whole fade before it goes.
    expect(inMotion[".carousel:not(:has(.active[data-crop='contain'])) .slide.outgoing"].transition).toBe('opacity var(--motion-fast) linear var(--transition-duration)');
  });

  it('fades one out as the next fades in on an upright phone, at one pace, and adds their light, so the ground never shows through both', () => {
    expect(whole).toEqual([".carousel:not(:has(.active[data-crop='contain'])) .slide.outgoing transition: opacity var(--transition-duration) var(--transition-ease)"]);
    expect(declarations('.slide').transition).toBe('opacity var(--transition-duration) var(--transition-ease)');
    const adds: string[] = [];
    root.walkDecls(/^(mix-blend-mode|isolation)$/, (decl) => void adds.push(`${(decl.parent!.parent as AtRule).params} ${(decl.parent as Rule).selector} ${decl.value}`));
    // Among the photographs alone, over a carousel that paints nothing itself there.
    expect(adds).toEqual(['(max-width: 39.99rem) and (orientation: portrait) .carousel isolate', '(max-width: 39.99rem) and (orientation: portrait) .slide plus-lighter']);
  });

  it('leaves Black its dip to black, and changes nothing outside motion', () => {
    expect(Object.keys(inMotion)).toHaveLength(2);
  });

  it('goes at one pace in every theme, Black included, only in motion', () => {
    const paces: string[] = [];
    root.walkDecls('--transition-duration', (decl) => void paces.push(`${(decl.parent as Rule).selector} ${decl.value} ${(decl.parent!.parent as AtRule).params}`));
    expect(paces).toEqual(['.carousel var(--motion-slow) (prefers-reduced-motion: no-preference)']);
  });
});

describe("Home's controls", () => {
  const controls = postcss.parse(read('HomeSequenceControls.module.css'));
  const found: Record<string, Record<string, string>> = {};
  controls.walkRules((rule: Rule) => {
    const at = rule.parent?.type === 'atrule' ? `${(rule.parent as AtRule).params} ` : '';
    rule.walkDecls((decl) => void ((found[`${at}${rule.selector}`] ??= {})[decl.prop] = decl.important ? `${decl.value} !important` : decl.value));
  });

  it('draw the ring inside the button, both its colours, clear of the count beside it', () => {
    const ring = found['.row .button:focus-visible'];
    expect(ring['outline-offset']).toBe('calc(-1 * var(--focus-ring-width))');
    expect(ring['box-shadow']).toBe('inset 0 0 0 calc(var(--focus-ring-width) + var(--focus-ring-offset)) var(--focus-ring-dark) !important');
  });
});

describe("Home's controls on the smallest phones", () => {
  it('give back in Pause what the count took for its ring, so they stay on one row, and nothing else changes', () => {
    const controls = postcss.parse(read('HomeSequenceControls.module.css'));
    const narrow: string[] = [];
    controls.walkAtRules('media', (at) => {
      if (at.params === '(max-width: 22.49rem)') at.walkDecls((decl) => void narrow.push(`${(decl.parent as Rule).selector} ${decl.prop}: ${decl.value}`));
    });
    expect(narrow).toEqual(['.playback padding: 0 0.5rem 0 0.375rem']);
  });
});

describe("Home's buttons", () => {
  it('stand 8 px apart, and the count, wide round its numbers, takes none of it', () => {
    const controls = postcss.parse(read('HomeSequenceControls.module.css'));
    const of: Record<string, string> = {};
    controls.walkRules(/^\.(row|position)$/, (rule: Rule) => rule.walkDecls(/^(gap|margin)$/, (decl) => void (of[`${rule.selector} ${decl.prop}`] = decl.value)));
    expect(of).toEqual({ '.row gap': '0.5rem', '.position margin': '0 -0.5rem' });
  });
});

describe("Home's count", () => {
  it('keeps 12 px each side of its numbers, where its ring and its patch are drawn, and the same width before it is a link', () => {
    const controls = postcss.parse(read('HomeSequenceControls.module.css'));
    const of = (selector: string, prop: string) => {
      let value: string | undefined;
      controls.walkRules(selector, (rule: Rule) => rule.walkDecls(prop, (decl) => void (value = decl.value)));
      return value;
    };
    expect(of('.position .button', 'padding')).toBe('0 0.75rem');
    expect(of('.position', 'min-width')).toBe('calc((var(--digits) * 2 + 1.7) * 1ch + 1.5rem)');
  });
});

describe("Home's slow zoom", () => {
  it('is still moving when the photograph changes, even after a rest on the controls gave it its whole time again', () => {
    const [, seconds, easing] = /^home-slow-zoom (\d+)s (\S+) forwards$/.exec(declarations('.zoom').animation)!;
    expect(Number(seconds) * 1000).toBeGreaterThan(2 * HOME_AUTO_ADVANCE_MS);
    expect(easing).toBe('linear');
  });
});

describe("Home's slide stylesheet", () => {
  it('has none of the dead thumbnail, optimized-layer or placeholder classes, nor their shimmer', () => {
    for (const name of ['thumbnailLayer', 'optimizedLayer', 'slidePlaceholder']) expect(CSS, name).not.toMatch(new RegExp(`\\.${name}\\b`));
    const keyframes: string[] = [];
    root.walkAtRules('keyframes', (rule: AtRule) => void keyframes.push(rule.params));
    expect(keyframes).toEqual(['home-slow-zoom']);
  });

  it('defines only classes CatalogSequence renders', () => {
    const classes = new Set<string>();
    root.walkRules((rule: Rule) => {
      for (const match of rule.selector.replace(/:global\([^)]*\)/g, '').matchAll(/\.([A-Za-z][\w-]*)/g)) classes.add(match[1]);
    });
    const source = read('CatalogSequence.tsx');
    expect([...classes].filter((name) => !source.includes(`styles.${name}`))).toEqual([]);
  });
});

describe("Home's controls under a mouse", () => {
  it('answer with reduced motion too, but not on a Play that does nothing', () => {
    const fills: string[] = [];
    postcss.parse(read('HomeSequenceControls.module.css')).walkRules(".button:not([aria-disabled='true']):hover", (rule) => {
      rule.walkDecls((decl) => void fills.push(`${(rule.parent as AtRule).params} ${decl.prop}: ${decl.value}`));
    });
    expect(fills).toEqual(['(hover: hover) and (pointer: fine) background: color-mix(in srgb, currentcolor 9%, transparent)']);
  });
});
