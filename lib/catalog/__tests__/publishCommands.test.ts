// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTsx, type TsxRun } from '../../../test/helpers/runTsx';
import { withLock } from '../../storage/lock';
import { CATALOG_LOCK, listActivations, revisionFilePath } from '../repository';
import { createTestCatalog, type TestCatalog } from '../testing';
import { writeAuthoredRecord } from '../working-layer-writer';
import { readActivePointer, readWorkingLayer } from '../working-layer';
import { VARIANT_BYTES } from './catalogFixtures';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function fixture(seed: number): Promise<TestCatalog> {
    const catalog = await createTestCatalog({ seed, photos: 3, series: 1, variantBytes: VARIANT_BYTES });
    cleanups.push(() => catalog.cleanup());
    return catalog;
}

/** photos <args> against `root`, with no PHOTOS_ACTOR unless `env` sets one. */
const photos = (root: string, args: string[], env: Record<string, string | undefined> = {}): Promise<TsxRun> =>
    runTsx('scripts/photos.ts', args, { env: { PHOTOGRAPHY_DATA_DIR: root, PHOTOS_ACTOR: undefined, ...env } });

const candidateOf = (output: string) => /^Candidate: (rev_[0-9a-f]{64})$/m.exec(output)?.[1] ?? null;
const eventsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => (JSON.parse(line) as { event: string; outcome?: string }));

/** Every entry under `root`, with its type, mode, size, mtime, and a file's SHA-256, so any write shows. */
function treeOf(root: string): Record<string, string> {
    const tree: Record<string, string> = {};
    for (const relative of fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
        const file = path.join(root, relative);
        const stat = fs.lstatSync(file);
        const digest = stat.isFile() ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : '';
        tree[relative] = `${stat.isDirectory() ? 'dir' : 'file'} ${(stat.mode & 0o7777).toString(8)} ${stat.size} ${stat.mtimeMs} ${digest}`;
    }
    return tree;
}

/** Every directory under `root`, and `root` itself, deepest first. */
const directoriesOf = (root: string): string[] => [
    ...fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).map((relative) => path.join(root, relative)).filter((entry) => fs.lstatSync(entry).isDirectory()).sort().reverse(),
    root,
];

async function breakAlt(catalog: TestCatalog): Promise<string> {
    const photo = (await readWorkingLayer(catalog.root)).photos[0];
    await writeAuthoredRecord({ ...photo, alt: null }, { expectedVersion: photo.version, root: catalog.root });
    return photo.id;
}

describe('photos validate', { timeout: 120_000 }, () => {
    it('prints the candidate and exits 0 when nothing but warnings remain, writing nothing anywhere in the data root', async () => {
        const catalog = await fixture(101);
        fs.rmSync(path.join(catalog.root, 'locks'), { recursive: true, force: true });
        const before = treeOf(catalog.root);
        const run = await photos(catalog.root, ['validate']);
        expect(run.code, run.stderr).toBe(0);
        expect(run.stdout).toContain('[photos] VALID: The working layer passes, with 0 errors and 0 warnings.');
        expect(candidateOf(run.stdout)).toBe(catalog.revisionId);
        expect(treeOf(catalog.root)).toEqual(before);
        expect(fs.existsSync(path.join(catalog.root, 'locks'))).toBe(false);
        expect(fs.existsSync(path.join(catalog.root, 'catalog'))).toBe(false);
    });

    it.skipIf(process.getuid?.() === 0)('runs on a data root it can only read', async () => {
        const catalog = await fixture(105);
        fs.rmSync(path.join(catalog.root, 'locks'), { recursive: true, force: true });
        const directories = directoriesOf(catalog.root);
        const modes = new Map(directories.map((dir) => [dir, fs.statSync(dir).mode & 0o7777]));
        cleanups.unshift(async () => {
            for (const [dir, mode] of [...modes].reverse()) fs.chmodSync(dir, mode);
        });
        for (const dir of directories) fs.chmodSync(dir, 0o500);

        const run = await photos(catalog.root, ['validate']);
        expect(run.code, run.stderr).toBe(0);
        expect(candidateOf(run.stdout)).toBe(catalog.revisionId);
    });

    it('prints each issue and exits 1 on an error', async () => {
        const catalog = await fixture(102);
        const photoId = await breakAlt(catalog);
        const run = await photos(catalog.root, ['validate']);
        expect(run.code).toBe(1);
        expect(run.stderr).toMatch(/^\[photos\] VALIDATION_FAILED: The working layer has \d+ errors? and \d+ warnings?\.$/m);
        expect(run.stderr).toMatch(new RegExp(`^error photo ${photoId} alt: .+ \\(description\\.[a-z-]+\\)$`, 'm'));
        expect(run.stderr).not.toContain(catalog.root);
    });

    it('exits 3 when the data root isn\'t there, and 2 on a usage error', async () => {
        const missing = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-cli-')), 'missing');
        cleanups.push(() => fs.promises.rm(path.dirname(missing), { recursive: true, force: true }));
        const notReady = await photos(missing, ['validate']);
        expect(notReady.code).toBe(3);
        expect(notReady.stderr).toContain('[photos] DATA_ROOT_NOT_READY: The data root is unavailable');
        const usage = await photos(missing, ['validate', '--fast']);
        expect(usage.code).toBe(2);
        expect(usage.stderr).toContain('Usage:');
        // #118: the carry-over and the launch publish are a new data root's one-time setup, not routine curation.
        expect(usage.stderr).toMatch(/carry-over \[--apply[^\n]*\n +One-time setup before the launch publish, only on a library the legacy site served; a fresh library skips it\./);
        expect(usage.stderr).toMatch(/publish \[--actor[^\n]*\n +--confirm-launch is for the launch publish only, a one-time setup step for a new data root, never a routine publish\./);
        expect(usage.stderr).not.toMatch(/legacy site\.|replaces the legacy/);
    });
});

describe('a title two published series share', { timeout: 120_000 }, () => {
    it('is a warning on validate and publish, on each series by slug, that never blocks or changes the exit code, and the activation counts it', async () => {
        // Removed with the test file's temp folder (test/helpers/runTemp.ts): this test deletes nothing.
        const catalog = await createTestCatalog({ seed: 131, photos: 3, series: [{ title: 'Fixture harbor' }, { title: 'FIXTURE HARBOR' }], variantBytes: VARIANT_BYTES });
        const warned = (output: string) => {
            for (const id of ['ser_fixture-01', 'ser_fixture-02']) {
                expect(output).toMatch(new RegExp(`^warning series ${id} title: .*fixture-01.*fixture-02.* \\(series\\.duplicate-title\\)$`, 'm'));
            }
        };
        const validated = await photos(catalog.root, ['validate']);
        expect(validated.code, validated.stderr).toBe(0);
        expect(validated.stdout).toContain('[photos] VALID: The working layer passes, with 0 errors and 2 warnings.');
        warned(validated.stdout);

        const published = await photos(catalog.root, ['publish', '--confirm-launch', '--expect', catalog.revisionId, '--reason', 'launch'], { PHOTOS_ACTOR: 'cli-test' });
        expect(published.code, published.stderr).toBe(0);
        expect(published.stdout).toContain(`[photos] PUBLISHED: Published ${catalog.revisionId} as revision 1.`);
        warned(published.stdout);
        expect((await listActivations(catalog.root))[0]).toMatchObject({ validation: { errors: 0, warnings: 2 } });
    });
});

describe('photos publish', { timeout: 120_000 }, () => {
    it('needs an actor, from --actor or PHOTOS_ACTOR, and a well-formed --expect', async () => {
        const catalog = await fixture(103);
        const noActor = await photos(catalog.root, ['publish', '--confirm-launch']);
        expect(noActor.code).toBe(2);
        expect(noActor.stderr).toContain('photos publish needs --actor <name> or PHOTOS_ACTOR.');
        const badExpect = await photos(catalog.root, ['publish', '--actor', 'test', '--expect', 'latest']);
        expect(badExpect.code).toBe(2);
        expect(fs.existsSync(path.join(catalog.root, 'catalog'))).toBe(false);
    });

    it('asks to confirm the launch, publishes once confirmed, and then has nothing to publish', async () => {
        const catalog = await fixture(104);
        const unconfirmed = await photos(catalog.root, ['publish'], { PHOTOS_ACTOR: 'cli-test' });
        expect(unconfirmed.code).toBe(3);
        expect(unconfirmed.stderr).toContain('[photos] LAUNCH_CONFIRMATION_REQUIRED: This is the first publish, which puts 3 photographs on the site. Confirm the launch to go ahead.');
        expect(unconfirmed.stderr).toContain('Launch: this first revision puts 3 photographs on the site.');
        expect(unconfirmed.stderr).toContain(`To publish exactly this candidate, run publish again with --confirm-launch --expect ${catalog.revisionId}.`);

        const published = await photos(catalog.root, ['publish', '--confirm-launch', '--expect', catalog.revisionId, '--reason', 'launch'], { PHOTOS_ACTOR: 'cli-test' });
        expect(published.code, published.stderr).toBe(0);
        expect(published.stdout).toContain(`[photos] PUBLISHED: Published ${catalog.revisionId} as revision 1.`);
        expect(published.stdout).toContain(`Active: ${catalog.revisionId}, revision 1`);
        expect(published.stdout).toContain('Launch: this first revision put 3 photographs on the site.');
        expect(published.stdout).not.toContain('checklist');
        expect(eventsOf(published.stdout).map((entry) => entry.event)).toEqual(['catalog.publish.started', 'catalog.publish.validated', 'catalog.publish.activated']);
        expect((await listActivations(catalog.root))[0]).toMatchObject({ actor: 'cli-test', reason: 'launch' });

        const again = await photos(catalog.root, ['publish', '--actor', 'cli-test']);
        expect(again.code).toBe(0);
        expect(again.stdout).toContain(`[photos] NO_CHANGES: ${catalog.revisionId} is already active.`);
    });

    it('exits 1 on validation errors and 4 on a damaged revision file', async () => {
        const catalog = await fixture(105);
        expect((await photos(catalog.root, ['publish', '--actor', 'test', '--confirm-launch'])).code).toBe(0);
        const photoId = await breakAlt(catalog);
        const invalid = await photos(catalog.root, ['publish', '--actor', 'test']);
        expect(invalid.code).toBe(1);
        expect(invalid.stderr).toMatch(new RegExp(`^error photo ${photoId} alt: `, 'm'));

        const photo = (await readWorkingLayer(catalog.root)).photos.find((entry) => entry.id === photoId);
        if (!photo) throw new Error('No photo record.');
        await writeAuthoredRecord({ ...photo, alt: { kind: 'decorative' } }, { expectedVersion: photo.version, root: catalog.root });
        const dryRun = await photos(catalog.root, ['publish', '--actor', 'test', '--dry-run']);
        expect(dryRun.code, dryRun.stderr).toBe(0);
        const candidateId = candidateOf(dryRun.stdout);
        if (!candidateId) throw new Error(`No candidate in ${dryRun.stdout}`);
        fs.writeFileSync(revisionFilePath(catalog.root, candidateId), '{"revisionId": "half');
        const damaged = await photos(catalog.root, ['publish', '--actor', 'test', '--expect', candidateId]);
        expect(damaged.code).toBe(4);
        expect(damaged.stderr).toContain(`[photos] INTEGRITY_MISMATCH: catalog/revisions/${candidateId}.json is not valid JSON.`);
        expect((await readActivePointer(catalog.root))?.revisionId).toBe(catalog.revisionId);
    });

    it('names the holder when another publish has the catalog lock', async () => {
        const catalog = await fixture(106);
        const { run, holder } = await withLock(CATALOG_LOCK, { root: catalog.root }, async () => {
            const record = JSON.parse(fs.readFileSync(path.join(catalog.root, 'locks', `${CATALOG_LOCK}.lock`), 'utf8')) as { acquiredAt: string };
            return { run: await photos(catalog.root, ['publish', '--actor', 'test', '--confirm-launch']), holder: record };
        });
        expect(run.code).toBe(3);
        expect(run.stderr).toContain(`[photos] CATALOG_LOCKED: Another publish or rollback holds the catalog lock: `);
        expect(run.stderr).toContain(`(pid ${process.pid} on ${os.hostname()}, since ${holder.acquiredAt})`);
    });

    it('lets two processes publishing at once end in one activation: PUBLISHED, and CATALOG_LOCKED or NO_CHANGES', async () => {
        const catalog = await fixture(107);
        const runs = await Promise.all([1, 2].map(() => photos(catalog.root, ['publish', '--actor', 'test', '--confirm-launch'])));
        const outcomes = runs.map((run) => /^\[photos\] ([A-Z_]+):/m.exec(`${run.stdout}${run.stderr}`)?.[1]).sort();
        expect(outcomes.includes('PUBLISHED')).toBe(true);
        expect([['CATALOG_LOCKED', 'PUBLISHED'], ['NO_CHANGES', 'PUBLISHED']]).toContainEqual(outcomes);
        expect(runs.map((run) => run.code).sort()).toEqual(outcomes[0] === 'CATALOG_LOCKED' ? [0, 3] : [0, 0]);
        expect((await listActivations(catalog.root)).filter((activation) => activation.status === 'committed')).toHaveLength(1);
    });
});
