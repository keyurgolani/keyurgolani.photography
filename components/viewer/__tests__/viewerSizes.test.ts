// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { fitSizes, zoomWidth } from '../viewerSizes';

const css = postcss.parse(fs.readFileSync(fileURLToPath(new URL('../StoryViewer.module.css', import.meta.url)), 'utf8'));

describe('fitSizes', () => {
    it('asks for the box each larger screen gives, and after those, for a browser that can\'t read min(), for a share of the screen', () => {
        expect(fitSizes(2400, 1600)).toBe(
            [
                '(min-width: 48rem) and (max-width: 64rem) and (orientation: portrait) min(100vw, 1.5 * max(72vh, 100vh - 15.5rem))',
                '(min-width: 70rem) and (min-height: 56.25rem) min(80vw, 1.5 * (100vh - 15rem))',
                '(min-width: 70rem) and (min-height: 49rem) min(80vw, 1.5 * (100vh - 13.2rem))',
                '(min-width: 48rem) and (min-height: 49rem) min(80vw, 1.5 * (100vh - 11.4rem))',
                '(min-width: 48rem) and (min-height: 40rem) min(80vw, 1.5 * max(35.25rem, 100vh - 10.8rem))',
                '(max-width: 64rem) and (orientation: portrait) and (min-aspect-ratio: 1500/1000) 150vh',
                '(max-width: 64rem) and (orientation: portrait) 100vw',
                '(min-width: 48rem) and (height < 40rem) and (min-aspect-ratio: 1875/1000) calc(150vh - 7.125rem)',
                '(min-width: 48rem) and (height < 40rem) 80vw',
                '(min-width: 48rem) and (min-aspect-ratio: 1875/1000) 150vh',
                '(min-width: 48rem) 80vw',
                '(min-aspect-ratio: 1500/1000) 150vh',
                '100vw',
            ].join(', '),
        );
    });

    it('never asks for less than a wide screen draws, and seldom for much more', () => {
        // StoryViewer.module.css's --viewer-stage-height on a wide screen, in px at the ordinary text size.
        const clamp = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));
        const box = (w: number, h: number) => {
            const pad = h < 784 ? 12 : clamp(12, 0.02 * w, 24);
            const statement = 1.5 * clamp(16, 14.4 + 0.004 * w, 19);
            const allowance = 4 + clamp(16, 0.025 * w, 28) + 1.2 * clamp(20, 16.8 + 0.008 * w, 28) + 12 + statement + clamp(0, h - 872, statement) + 8;
            return h < 784 ? h - 76 - clamp(0, h - 640, allowance) : h - 56 - 2 * pad - allowance;
        };
        const asked = (w: number, h: number) => {
            if (h < 784) return Math.max(564, h - 172.8);
            return h - 16 * (w < 1120 ? 11.4 : h < 900 ? 13.2 : 15);
        };
        for (let w = 1024; w <= 2560; w += 8) {
            for (let h = 640; h <= 1440; h += 4) {
                expect(asked(w, h), `${w}x${h}`).toBeGreaterThanOrEqual(box(w, h));
                expect(asked(w, h), `${w}x${h}`).toBeLessThan(box(w, h) * 1.09);
            }
        }
    });

    it('splits wide screens where the CSS does: the title line\'s room starts at 40rem tall, where the offset rule stops', () => {
        const reserves = new Map<string, string>();
        css.walkAtRules('media', (rule: AtRule) => {
            rule.walkDecls('--viewer-reading-lead', (decl) => {
                reserves.set(rule.params, decl.value);
            });
        });
        // In this order: up to 49rem the second replaces the first, growing from nothing at 40rem, so one more pixel of height never halves the photograph.
        expect([...reserves.keys()]).toEqual(['(min-width: 48rem) and (min-height: 40rem)', '(min-width: 48rem) and (max-height: 48.99rem)']);
        expect(reserves.get('(min-width: 48rem) and (max-height: 48.99rem)')).toBe('clamp(0px, 100dvh - 40rem, var(--viewer-reading-allowance))');
        expect(fitSizes(2400, 1600)).toContain('(min-width: 48rem) and (height < 40rem) ');
    });

    it('keeps one lead for every photograph, whatever its title and caption (9a\'s fixed stage), and a title line that holds it', () => {
        const leads = new Map<string, string>();
        const blocks = new Map<string, string>();
        css.walkAtRules('media', (rule: AtRule) => {
            // The one a small laptop's window replaces it with, above, is the same for every photograph too.
            if (rule.params.includes('max-height')) return;
            rule.walkDecls('--viewer-reading-lead', (decl) => {
                leads.set((decl.parent as Rule).selector, decl.value.replace(/\s+/g, ' '));
            });
            rule.walkDecls('min-height', (decl) => {
                if ((decl.parent as Rule).selector === '.lead') blocks.set(rule.params, decl.value.replace(/\s+/g, ' '));
            });
        });
        // No rule reads what the reading area holds, so the stage can't change height from one photograph to the next.
        expect([...leads.keys()]).toEqual(['.viewer']);
        expect(css.toString()).not.toMatch(/:has\(\.(title|caption)/);
        expect(leads.get('.viewer')).toBe('calc(var(--viewer-reading-allowance) - (var(--viewer-stage-chrome) - 2 * var(--viewer-stage-pad)))');
        let allowance = '';
        css.walkDecls('--viewer-reading-allowance', (decl) => {
            allowance = decl.value.replace(/\s+/g, ' ');
        });
        // The allowance is the title's line and the caption's first one, and on a tall screen its second, with the rule, the padding, and the gaps.
        expect(allowance).toBe('calc(4px + var(--viewer-reading-pad) + 1.2 * var(--viewer-title-size) + 0.75rem + 1.5 * var(--gah-type-statement) + var(--viewer-second-line) + 0.5rem)');
        // Where the lead applies, the title and the caption sit in a block that tall, so what follows starts under the first screen.
        expect(blocks).toEqual(new Map([['(min-width: 48rem) and (min-height: 40rem)', 'calc(1.2 * var(--viewer-title-size) + 0.75rem + 1.5 * var(--gah-type-statement) + var(--viewer-second-line))']]));
    });

    it('gives an upright tablet the full width where the CSS puts the arrows under the photograph', () => {
        const stacked: string[] = [];
        css.walkAtRules('media', (rule: AtRule) => {
            if (rule.toString().includes("'previous next'")) stacked.push(rule.params);
        });
        expect(stacked).toHaveLength(1);
        expect(stacked[0]).toContain(', (max-width: 64rem) and (orientation: portrait)');
    });

    it('takes off what the CSS box does there: the header and the stage chrome', () => {
        const rem = (property: string) => {
            let value: string | undefined;
            css.walkRules('.viewer', (rule) => {
                if (rule.parent?.type !== 'atrule' || (rule.parent as AtRule).params !== '(min-width: 48rem) and (max-height: 48.99rem), (min-width: 30rem) and (max-height: 29.99rem)') return;
                rule.walkDecls(property, (decl) => {
                    value = decl.value;
                });
            });
            expect(value, property).toMatch(/^\d+(\.\d+)?rem$/);
            return parseFloat(value!);
        };
        const offset = rem('--viewer-header') + rem('--viewer-stage-chrome');
        expect(fitSizes(2400, 1600)).toContain(`calc(150vh - ${offset * 1.5}rem)`);
    });
});

describe('zoomWidth (#7)', () => {
    it('doubles the photograph up to its file, and always makes it at least 1.6 times as large, in whole pixels', () => {
        expect([zoomWidth(600, 1920), zoomWidth(960, 1920), zoomWidth(1100, 1920), zoomWidth(1200, 1920), zoomWidth(2400, 1920)]).toEqual([1200, 1920, 1920, 1920, 3840]);
        // Rounded up, so a fractional fitted width never zooms to less than that.
        expect(zoomWidth(500.4, 1920)).toBe(1001);
        expect(zoomWidth(1919.4, 1600)).toBe(3072);
        expect(zoomWidth(null, 1920)).toBe(1920);
        expect(zoomWidth(0, 1920)).toBe(1920);
    });

    it('is the rule the box follows, from the size it has unzoomed in the window as it is', () => {
        const widths = (selector: string) => {
            const found: string[] = [];
            css.walkRules((rule) => {
                if (rule.selectors.includes(selector)) rule.walkDecls('width', (decl) => void found.push(decl.value));
            });
            return found;
        };
        // One width each, so whatever sizes the unzoomed box, on a phone too, is what Zoom enlarges.
        expect(widths('.frame')).toEqual(['var(--fit)']);
        expect(widths('.viewport[data-zoomed] .frame')).toEqual([
            // On an upright phone, on until it fills the height.
            'max(min(2 * var(--fit), max(1.6 * var(--fit), var(--zoom-file))), min(4 * var(--fit), var(--zoom-file), (var(--viewer-phone-stage, 0px) - var(--viewer-stage-pad)) * var(--ratio, 3 / 2)))',
        ]);
    });
});

describe('the failed photograph\'s sentence (#7)', () => {
    it('reads in sentence case, as written', () => {
        const rules: Rule[] = [];
        css.walkRules((rule) => {
            if (rule.selector.split(',').some((part) => part.trim() === '.failedLabel')) rules.push(rule);
        });
        expect(rules.length).toBeGreaterThan(0);
        const transforms: string[] = [];
        for (const rule of rules) rule.walkDecls('text-transform', (decl) => void transforms.push(decl.value));
        expect(transforms).not.toContain('uppercase');
    });
});

describe("the Viewer's text (#7)", () => {
    it('sets a description as it sets a caption, so the words keep one voice from photograph to photograph', () => {
        const voices = (selector: string) => {
            const found: string[] = [];
            css.walkRules((rule) => {
                if (rule.selectors.includes(selector)) rule.walkDecls(/^(font-family|font-size|line-height|color)$/, (decl) => void found.push(`${decl.prop}: ${decl.value}`));
            });
            return found;
        };
        expect(voices('.descriptionText')).toContain('font-family: var(--gah-font-serif)');
        expect(voices('.descriptionText')).toEqual(voices('.caption'));
    });

    it('draws no text at no size: the heading is named by its aria-label, not by hidden text', () => {
        const zero: string[] = [];
        css.walkDecls('font-size', (decl) => {
            if (/^0(px|rem|em)?$/.test(decl.value.trim())) zero.push(`${(decl.parent as Rule).selector}: ${decl.value}`);
        });
        expect(zero).toEqual([]);
        expect(css.toString()).not.toContain('.spokenPosition');
    });
});
