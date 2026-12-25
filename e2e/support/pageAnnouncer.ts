import type { Page } from '@playwright/test';
import { recordLive } from './liveRecord';
import { expect } from './test';

/** The live region that says each page change (components/site/PageAnnouncer.tsx). */
export const PAGE_ANNOUNCER = '[data-page-announcer]';

/** Records what the site says of page changes from now on, in this document. */
export const recordPages = (page: Page) => recordLive(page, PAGE_ANNOUNCER);

/** Longer than the looks PageAnnouncer takes at a page that isn't settled, so a late or a second announcement has come. */
const SETTLED_MS = 400;

/** The page changes since `heard` began were said exactly so, each once, by the site alone: Next's announcer isn't there to speak. */
export async function expectSaid(page: Page, heard: () => Promise<string[]>, names: string[], why?: string): Promise<void> {
    await expect.poll(heard, why).toEqual(names);
    await page.waitForTimeout(SETTLED_MS);
    expect(await heard(), why).toEqual(names);
    await expect(page.locator('next-route-announcer'), why).toHaveCSS('display', 'none');
    await expect(page.getByRole('alert'), why).toHaveCount(0);
}
