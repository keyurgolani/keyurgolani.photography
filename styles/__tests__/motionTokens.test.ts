// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { HOME_CHROME_FADE_MS } from '../../components/home/homeChromeConfig';
import { DURATION_MS } from '../../components/motion/tokens';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const stylesheets = ['app', 'components', 'styles'].flatMap((dir) =>
    fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css')).map((file) => path.posix.join(dir, file.split(path.sep).join('/'))),
);

/** The set pieces that keep a time of their own, and how many declarations each file may have. */
const SET_PIECES: Record<string, number> = {
    // The reduced-motion baseline's near-zero durations.
    'app/globals.css': 3,
    // Zoom waits a second for a slow page before it dims, and the photograph 400 ms for a slow move, under reduced motion too.
    'components/viewer/StoryViewer.module.css': 2,
    // A pressed photograph dims once its page is 400 ms late, under reduced motion too.
    'components/work/SeriesCatalog.module.css': 1,
    'components/series/SeriesPage.module.css': 1,
    // The opening: the portrait and its ring.
    'components/HeroReveal.module.css': 1,
    'components/ProfilePicture.module.css': 2,
    'components/ParallaxCard.module.css': 1,
    // Home's slow zoom, the hold of a photograph under the one fading in over it, and Black's steps without a dip.
    'components/home/HomeSequence.module.css': 3,
    // A loading page stays blank for its first second.
    'components/site/LoadingState.module.css': 1,
    // Home's count holds still until a move is 400 ms late, under reduced motion too.
    'components/home/HomeSequenceControls.module.css': 1,
};

/** Every declaration in `file` that times motion with a number instead of a token. */
function literals(file: string): string[] {
    const found: string[] = [];
    postcss.parse(read(file), { from: file }).walkDecls(/^(transition|animation)(-duration|-delay)?$/, (decl) => {
        if (/(^|[\s,(])\d*\.?\d+m?s\b/.test(decl.value)) found.push(`${decl.prop}: ${decl.value}`);
    });
    return found;
}

describe('the motion tokens', () => {
    it('are the same for stylesheets and scripts', () => {
        const css = read('styles/tokens.css');
        for (const [name, ms] of Object.entries(DURATION_MS)) expect(css).toContain(`--motion-${name}: ${ms}ms;`);
        expect(HOME_CHROME_FADE_MS, "Home's chrome fades for --motion-base").toBe(DURATION_MS.base);
    });

    it('are all zero under reduced motion', () => {
        const reduced = /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{([^}]*)\}/.exec(read('styles/tokens.css'))?.[1] ?? '';
        for (const name of Object.keys(DURATION_MS)) expect(reduced).toContain(`--motion-${name}: 0ms`);
    });

    it.each(stylesheets)('time everything in %s but its named set pieces', (file) => {
        const found = literals(file);
        expect(found, found.join('\n')).toHaveLength(SET_PIECES[file] ?? 0);
    });
});
