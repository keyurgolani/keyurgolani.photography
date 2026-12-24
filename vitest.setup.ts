import '@testing-library/jest-dom/vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach } from 'vitest';
import { installMatchMedia } from './test/matchMedia';
import { removeTemp } from './test/helpers/runTemp';
import { installDocumentVisibility } from './test/visibility';

// Each test file's temp folders go in one of its own, inside the run's (test/helpers/runTemp.ts). Vitest runs a setup file's
// afterAll after the file's own, and after a failure too, so a long run never holds more than the files in progress.
const outer = process.env.TMPDIR;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'file-'));
process.env.TMPDIR = temp;
afterAll(() => {
    process.env.TMPDIR = outer;
    try {
        removeTemp(temp);
    } catch {
        // A child still writing, or a test's own stand-in for fs: the run's teardown removes it.
    }
});

// jsdom has no matchMedia and pins visibility, so every DOM test starts with
// motion allowed and the page visible. Node-environment tests have neither.
beforeEach(() => {
    if (typeof window === 'undefined') return;
    installMatchMedia();
    installDocumentVisibility();
});
