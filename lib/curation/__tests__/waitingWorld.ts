import fs from 'node:fs';
import { expect } from 'vitest';
import type { CurationEvent } from '../events';
import { listEvents } from '../repository';
import { archiveMissing } from '../resolutions';
import { createMissingWorld, type MissingWorld } from './missingWorld';
import { P_PATH, type Images } from './replacementWorld';

/** An archived photograph whose bytes are back at another path, so its new item offers Restore. The caller cleans `w` up. */
export async function archivedBack(images: Images): Promise<{ w: MissingWorld; item: CurationEvent }> {
    const w = await createMissingWorld(images);
    fs.rmSync(w.lib.file(P_PATH));
    await w.pass();
    const missing = await w.event(w.missingId);
    expect(await archiveMissing({ root: w.root, eventId: missing.id, expectedVersion: missing.version, expectedBase: w.revisionId, actor: 'curator:test' })).toMatchObject({ ok: true });
    await w.pass();
    fs.mkdirSync(w.lib.file('returned'));
    fs.writeFileSync(w.lib.file('returned/landscape.jpg'), images.original);
    await w.pass();
    return { w, item: (await listEvents(w.root)).events.find((entry) => entry.type === 'new' && entry.derivedFacts.sourcePath === 'returned/landscape.jpg') as CurationEvent };
}

export function sendFrom(event: Pick<CurationEvent, 'id' | 'version'>, base: string | null, extra: Record<string, string> = {}): FormData {
    const form = new FormData();
    for (const [name, value] of Object.entries({ eventId: event.id, version: String(event.version), base: base ?? 'none', ...extra })) form.set(name, value);
    return form;
}
