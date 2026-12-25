import { plainKey, type StepKey } from './viewerKeys';

/** Escape on a photograph's own page presses its Close, a link, as Enter on it would. The modal's own cancel closes that. */
export function pressClose(page: HTMLElement | null, event: StepKey): void {
    if (plainKey(event)) page?.querySelector<HTMLElement>('[data-viewer-close]')?.click();
}
