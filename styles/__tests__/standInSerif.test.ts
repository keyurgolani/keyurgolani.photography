// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');

describe("Android's stand-in serif (m-340)", () => {
    const [, name] = /fallback: \['([^']+)'\]/.exec(read('app/fonts.ts'))!;

    it('is the face the tokens draw', () => {
        expect(read('styles/tokens.css')).toContain(`font-family: '${name}';`);
    });

    // The build writes the name without its quotes, and a browser drops the whole list, our serif with it, when an
    // unquoted name begins with a word CSS keeps for itself.
    it('has a name a browser reads without quotes', () => {
        expect(name).toMatch(/^[A-Za-z][\w-]*( [A-Za-z][\w-]*)*$/);
        expect(name.split(' ')[0].toLowerCase()).not.toMatch(/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|math|emoji|ui-.*|inherit|initial|unset|revert|default)$/);
    });
});
