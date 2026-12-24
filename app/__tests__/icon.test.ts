// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const icon = fs.readFileSync(path.join(process.cwd(), 'app/icon.svg'), 'utf8');

describe('the tab icon', () => {
    it('draws its ring brighter on a dark tab bar alone', () => {
        expect(icon).toMatch(/<circle class="ring"[^>]*stroke-opacity="0.38"/);
        expect(icon).toContain('@media (prefers-color-scheme: dark) { .ring { stroke-opacity: 0.85 } }');
    });
});
