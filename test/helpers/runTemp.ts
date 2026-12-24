import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Vitest's global setup: one temp folder for the whole run, which every
 * worker, test helper and child process takes from TMPDIR. vitest.setup.ts
 * gives each test file a folder of its own inside it and removes that when
 * the file ends, and this removes the rest when the run does, whether its
 * tests passed or failed. The helpers used to leave theirs behind, and
 * thousands of `purge-fixture-*` folders filled a machine's /tmp.
 *
 * A run killed outright (SIGKILL) leaves its one folder.
 */
export default function setup(): () => void {
    const outer = process.env.TMPDIR;
    const run = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kg-photos-tests-')));
    process.env.TMPDIR = run;
    return () => {
        if (outer === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = outer;
        removeTemp(run);
    };
}

/** Remove a folder this suite made, and what a test left read-only in it. A symlink in it is removed, never followed. */
export function removeTemp(dir: string): void {
    const remove = () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    try {
        remove();
    } catch {
        unlockFolders(dir);
        remove();
    }
}

function unlockFolders(dir: string): void {
    fs.chmodSync(dir, 0o700);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) unlockFolders(path.join(dir, entry.name));
    }
}
