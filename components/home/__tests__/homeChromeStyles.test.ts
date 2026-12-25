// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';

const sheet = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../HomeChrome.module.css', import.meta.url)), 'utf8'));
/** An upright phone, whose photograph is whole and whose words stand on the ground. */
const UPRIGHT = '(max-width: 68.75rem) and (orientation: portrait)';
const last = (selector: string, prop: string, upright = false) => {
  let value: string | undefined;
  sheet.walkRules((rule) => {
    if (((rule.parent as AtRule).params === UPRIGHT) !== upright) return;
    if (rule.selectors.includes(selector)) rule.walkDecls(prop, (decl) => void (value = decl.value));
  });
  return value;
};

describe("Home's controls", () => {
  it('stay clear of the print\'s edge, while the title starts where the menu does', () => {
    expect(last('.story', '--home-print-inline')).toBe('var(--site-gutter)');
    expect(last('.chrome', '--home-print-inline')).toBe('max(var(--site-gutter), calc(var(--gah-stage-inset, 0px) + 0.75rem))');
    expect(last('.sequence', 'padding')).toBe('0 var(--home-print-inline) var(--home-print-corner)');
  });
});

describe("Home's words on a big monitor", () => {
  const TOKENS = fs.readFileSync(fileURLToPath(new URL('../../../styles/tokens.css', import.meta.url)), 'utf8');

  it.each(['--gah-type-display', '--gah-type-statement', '--gah-type-ui'])("%s grows from the size every page's stops at, so nothing jumps on the way", (token) => {
    let big: string | undefined;
    sheet.walkAtRules('media', (rule) => {
      if (rule.params === '(min-width: 120rem)') rule.walkDecls(token, (decl) => void (big = decl.value));
    });
    const [, floor, vw] = /^clamp\(([\d.]+)rem, ([\d.]+)vw, [\d.]+rem\)$/.exec(big!)!;
    const everywhere = new RegExp(`${token}: (?:clamp\\(.*, )?([\\d.]+)rem\\)?;`).exec(TOKENS)![1];
    expect(floor).toBe(everywhere);
    expect(Math.abs((Number(vw) / 100) * 1920 - Number(floor) * 16)).toBeLessThan(1);
  });
});

// A backdrop-filter sees nothing past an ancestor under full opacity, so a layer that fades shows its glass unfrosted.
describe("Home's chrome fades its pieces, not its layer", () => {
  it('switches the layer with no transition of its own, and off only once receding ends', () => {
    expect(last('.chrome', 'transition')).toBe('--chrome-shown var(--motion-base) var(--ease-standard)');
    expect(last(".root[data-interface-state='receding'] .chrome", 'opacity')).toBe('1');
  });

  it('stays up for keyboard focus, and for a pressed link while its page is on the way', () => {
    const held = '.root:has(.chrome :is(:focus-visible, [data-pending]))';
    expect(last(`${held} :is(.chrome, .vignette)`, 'opacity')).toBe('1');
    expect(last(`${held} :is(.chrome, .vignette)`, '--chrome-shown')).toBe('1');
    expect(last(`${held} .chrome`, 'pointer-events')).toBe('auto');
  });

  it('shows the slideshow controls alone for a step, and fades the rest in beside them', () => {
    const during = ".root:is([data-home-step='shown'], [data-home-step='going'])";
    expect(last(`${during} .chrome`, 'opacity')).toBe('1');
    expect(last(`${during} :is(.nav, .story)`, '--chrome-shown')).toBe('0');
    expect(last(".root[data-home-step='shown'] .chrome", '--chrome-shown')).toBe('1');
    expect(last('.root[data-home-step] :is(.nav, .story)', 'transition')).toBe(last('.chrome', 'transition'));
  });

  it('fades every piece by the one number', () => {
    expect(last('.chrome :is(.nav > *, .story > * > *, .sequence > * > *)', 'opacity')).toBe('var(--chrome-shown)');
  });

  it('is up while Home loads with reduced motion, which has no opening, and in no other loading', () => {
    const loading: string[] = [];
    sheet.walkRules(/data-home-loading/, (rule) => void loading.push(`${(rule.parent as AtRule).params} ${rule.selector}`));
    expect(loading).toEqual(["(prefers-reduced-motion: reduce) .root[data-home-loading='true'] :is(.chrome, .vignette)"]);
    expect(last(".root[data-home-loading='true'] :is(.chrome, .vignette)", 'opacity')).toBe('1');
  });
});

describe('Enter the series in Black', () => {
  it('stands on a shade that keeps its words at 7:1 over a white photograph', () => {
    const alpha = Number(/^rgb\(0 0 0 \/ ([\d.]+)\)$/.exec(last(":global(html[data-theme='black']) .root", '--gah-action')!)![1]);
    const lum = (c: number) => ((c / 255 + 0.055) / 1.055) ** 2.4;
    expect((lum(245) + 0.05) / (lum(255 * (1 - alpha)) + 0.05)).toBeGreaterThan(7);
  });
});

describe("Home on an upright phone", () => {
  const sequence = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../HomeSequence.module.css', import.meta.url)), 'utf8'));

  it("hangs the theme's mat on the photograph itself, in a box of its own shape, but not round one that failed", () => {
    const of = (selector: string, prop: string) => {
      let value: string | undefined;
      sequence.walkRules(selector, (rule) => {
        if ((rule.parent as AtRule).params === UPRIGHT) rule.walkDecls(prop, (decl) => void (value = decl.value));
      });
      return value;
    };
    expect(of('.slide:not([data-failed]) > picture', 'box-shadow')).toBe('var(--gah-stage-surround, none)');
    expect(of('.slide > picture', 'width')).toBe('min(100cqw, 100cqh * var(--shape))');
    expect(of('.slide > picture', 'height')).toBe('min(100cqh, 100cqw / var(--shape))');
    // The mat is outside the photograph, so the slide keeps room for it, and nothing clips it at the carousel's edge.
    expect(of('.carousel', 'inset')).toBe('0');
    expect(of('.carousel > .slide', 'padding')).toContain('var(--gah-room-md, 0px)');
  });

  it('shows the photograph whole, without the slow zoom that would crop it', () => {
    const decls: string[] = [];
    sequence.walkAtRules('media', (rule) => {
      if (rule.params === UPRIGHT) rule.walkDecls(/^(object-fit|animation)$/, (decl) => void decls.push(`${decl.prop}: ${decl.value}`));
    });
    expect(decls).toEqual(['object-fit: contain', 'animation: none']);
  });

  it("stands on the theme's own ground, Dark's too", () => {
    expect(last('.root', '--home-ground', true)).toBe('var(--gah-ground)');
  });

  it('brings the ground up under the words in place of every wash', () => {
    expect(last('.vignette', 'background', true)).toContain('var(--home-ground, #000) var(--home-hold-at), transparent');
  });

  it('stands the words on solid ground at the ordinary size, and lets the photograph show faintly behind enlarged ones', () => {
    expect(last('.vignette', '--home-ground', true)).toBeUndefined();
    expect(last('.root[data-text-enlarged] .vignette', '--home-ground', true)).toBe('color-mix(in srgb, var(--gah-ground) 86%, transparent)');
  });
});

describe("Enter the series over a dark photograph", () => {
  it("takes the copy's light ink as its fill and the scrim as its words, in Light and Bright alone", () => {
    const tone = ":global(html:is([data-theme='light'], [data-theme='bright'])) .root[data-copy-tone='dark']";
    expect(last(tone, '--gah-action')).toBe('var(--gah-scrim-ink)');
    expect(last(tone, '--gah-action-ink')).toBe('rgb(var(--gah-scrim-rgb))');
  });
});

describe("Enter the series over a dark photograph", () => {
  it("takes the copy's light ink as its fill and the scrim as its words, in Light and Bright alone", () => {
    const tone = ":global(html:is([data-theme='light'], [data-theme='bright'])) .root[data-copy-tone='dark']";
    expect(last(tone, '--gah-action')).toBe('var(--gah-scrim-ink)');
    expect(last(tone, '--gah-action-ink')).toBe('rgb(var(--gah-scrim-rgb))');
  });
});

describe("Home's words before the photograph is measured", () => {
  it('are held by an animation of their own, so they always come, and never from keyboard focus', () => {
    const held = ":global(html:is([data-theme='light'], [data-theme='bright'])) .root[data-copy-wait='on'][data-interface-state='interactive']:not(:has(.chrome :focus-visible)) .story";
    expect(last(held, 'animation')).toBe('home-words calc(2.5 * var(--motion-slow))');
    expect(last(held, 'opacity')).toBeUndefined();
    const stops: string[] = [];
    sheet.walkAtRules('keyframes', (at) => at.walkRules((rule) => void stops.push(`${at.params} ${rule.selector}`)));
    expect(stops).toEqual(['home-words 0%, 80%', 'home-words-in from']);
  });
});

describe('the ground behind the words on an upright phone or tablet', () => {
  it('waits for the title to be measured, so a guess never covers the foot of the photograph', () => {
    const holds: string[] = [];
    sheet.walkDecls('--home-hold-at', (decl) => void (decl.important && holds.push(decl.value)));
    expect(holds).toEqual(['calc(100% - var(--home-copy-top, 100%) + 0.75rem)']);
  });
});
