// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// #132's review, L3: the error page's nav and the theme menu's popover styles load lazily, off every route's first
// load (perf5's JS budget). Unit tests can't see an eager import come back, since a synchronous component renders as
// well as a lazy one, so this reads the sources: each module named here may reach them only through `import()`.

const root = path.resolve(import.meta.dirname, '..', '..');
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
/** Every module a source imports statically: `import … from '…'`, `import '…'` and `export … from '…'`. */
const staticImports = (text: string) => [...text.matchAll(/^\s*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((match) => match[1]);
const dynamicImports = (text: string) => [...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);

const LAZY = [
    { file: 'app/error.tsx', lazy: '@/components/site/SiteNav' },
    { file: 'components/ThemeMenu.tsx', lazy: './ThemeMenuPopoverStyles' },
];

describe('the lazy loads off every route', () => {
    for (const { file, lazy } of LAZY) {
        it(`${file} reaches ${lazy} only through import(), and never next/dynamic`, () => {
            const text = source(file);
            expect(staticImports(text)).not.toContain(lazy);
            expect(staticImports(text)).not.toContain('next/dynamic');
            expect(dynamicImports(text)).toContain(lazy);
        });
    }

    it('app/error.tsx keeps the theme menu out too: nothing it imports statically brings SiteNav or ThemeMenu', () => {
        const imports = staticImports(source('app/error.tsx'));
        for (const module of imports) expect(module).not.toMatch(/(?:^|\/)(?:SiteNav|ThemeMenu)$/);
        // The static nav it shows meanwhile has no scripts of its own beyond the route helpers.
        expect(staticImports(source('components/site/StaticSiteNav.tsx')).sort()).toEqual(['./SiteNav.module.css', './nav', './siteRoutesContext']);
    });

    // Next sends app/not-found.tsx with every page. A client part of it that the root layout doesn't hold brings a second
    // copy of the menu and the links with it: 7.7 KB compressed, on every page.
    it('the root layout holds the client parts of the not-found page', () => {
        const layout = staticImports(source('app/layout.tsx'));
        expect(layout).toEqual(expect.arrayContaining(['../components/site/SiteNav', '../components/site/StatusHeading']));
        // LinkPending and next/link come with SiteNav; StatusHeading comes from StatusPage.
        expect(staticImports(source('components/site/SiteNav.tsx'))).toEqual(expect.arrayContaining(['./LinkPending', '@/components/IntentPrefetchLink']));
        expect(staticImports(source('components/IntentPrefetchLink.tsx'))).toContain('next/link');
        const held = ['next/link', '@/components/site/LinkPending', '@/components/site/SiteNav'];
        const isClient = (module: string) => module === 'next/link' || (/^@\/.*\/[A-Z]\w*$/.test(module) && /^'use client'/.test(source(`${module.slice(2)}.tsx`)));
        expect(staticImports(source('app/not-found.tsx')).filter(isClient).sort()).toEqual([...held].sort());
    });

    it('reads imports as written', () => {
        expect(staticImports("import a from 'x';\nimport { b } from \"y\";\nimport 'z.css';\nexport { c } from 'w';")).toEqual(['x', 'y', 'z.css', 'w']);
        expect(dynamicImports("lazy(() => import('x'))")).toEqual(['x']);
    });
});
