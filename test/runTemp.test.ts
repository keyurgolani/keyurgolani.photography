// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import setup, { removeTemp } from './helpers/runTemp';

const mode = (dir: string) => fs.statSync(dir).mode & 0o777;

describe("the run's temp folder", () => {
    it("holds one folder per test file, which is this file's TMPDIR", () => {
        expect(process.env.TMPDIR).toBe(os.tmpdir());
        expect(path.basename(os.tmpdir())).toMatch(/^file-/);
        expect(path.basename(path.dirname(os.tmpdir()))).toMatch(/^kg-photos-tests-/);
    });

    it('is made and removed by the run, with whatever its tests left in it, and TMPDIR goes back', () => {
        const before = process.env.TMPDIR;
        const teardown = setup();
        const run = os.tmpdir();
        expect(path.dirname(run)).toBe(fs.realpathSync(before as string));
        fs.mkdirSync(path.join(run, 'purge-fixture-left', 'data'), { recursive: true });
        teardown();
        expect(fs.existsSync(run)).toBe(false);
        expect(process.env.TMPDIR).toBe(before);
    });

    it("removes read-only folders, and leaves what a symlink points at", () => {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
        fs.writeFileSync(path.join(outside, 'kept.txt'), 'kept');
        fs.chmodSync(outside, 0o750);
        const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'read-only-'));
        const locked = path.join(temp, 'data', 'locked');
        fs.mkdirSync(locked, { recursive: true });
        fs.writeFileSync(path.join(locked, 'set.json'), '{}');
        fs.symlinkSync(outside, path.join(temp, 'data', 'link'));
        fs.chmodSync(locked, 0o500);
        fs.chmodSync(path.dirname(locked), 0o500);
        removeTemp(temp);
        expect(fs.existsSync(temp)).toBe(false);
        expect(fs.readFileSync(path.join(outside, 'kept.txt'), 'utf8')).toBe('kept');
        expect(mode(outside)).toBe(0o750);
    });
});
