// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { holdsIn, lightSheet } from '../scripts/noScriptLight.mjs';

const rules = (css: string): string[] => (lightSheet([css]) as string).trim().split('\n').filter(Boolean);

describe('Light for a visitor without scripts', () => {
    it.each([
        ['html[data-theme=light] .a', true, false],
        ["html[data-theme='dark'] .a", false, true],
        ['html[data-theme] .a', true, true],
        ['html:not([data-theme=light],[data-theme=bright]) .a', false, true],
        ['html:is([data-theme=light], [data-theme=bright]) .a', true, false],
        ['html[data-theme=black] .a', false, false],
    ])('reads which theme %s is for', (selector, light, dark) => {
        expect([holdsIn(selector, 'light'), holdsIn(selector, 'dark')]).toEqual([light, dark]);
    });

    it("gives the server's page what the stylesheets say of Light, in their order and under their conditions, and nothing of the others", () => {
        const css = `
            html[data-theme=light]{--ink:#29231d}
            html[data-theme=bright]{--ink:#0b0b0b}
            @media (prefers-contrast:more){html[data-theme]{--soft:var(--ink)}}
            :is(html[data-theme=light] .b,html[data-theme=bright] .b){color:red}
            .plain{color:blue}`;
        expect(rules(css)).toEqual(['html[data-theme]{--ink:#29231d}', '@media (prefers-contrast:more){html[data-theme]{--soft:var(--ink)}}', 'html[data-theme] .b{color:red}']);
    });

    it('first puts back what Dark alone sets, to what the element has with no theme', () => {
        const css = `
            .a{opacity:.12}
            @media (max-width:40rem){.a{opacity:.2}}
            html[data-theme=dark] .a{opacity:.06;margin-top:1px}
            html[data-theme=light] .a{color:red}`;
        expect(rules(css)).toEqual([
            'html[data-theme] .a{opacity:unset}',
            'html[data-theme] .a{opacity:.12}',
            '@media (max-width:40rem){html[data-theme] .a{opacity:.2}}',
            'html[data-theme] .a{margin-top:unset}',
            'html[data-theme] .a{color:red}',
        ]);
    });
});
