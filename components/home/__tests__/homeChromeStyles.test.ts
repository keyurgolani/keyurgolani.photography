// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';

const sheet = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../HomeChrome.module.css', import.meta.url)), 'utf8'));
const last = (selector: string, prop: string) => {
  let value: string | undefined;
  sheet.walkRules((rule) => {
    if (rule.selectors.includes(selector)) rule.walkDecls(prop, (decl) => void (value = decl.value));
  });
  return value;
};

describe("Home's controls", () => {
  it("end where the menu's do, on the inline margin the title starts at", () => {
    expect(last('.sequence', 'padding')).toBe('0 var(--home-print-inline) var(--home-print-corner)');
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
