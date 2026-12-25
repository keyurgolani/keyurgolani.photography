import { act } from '@testing-library/react';

/** Records what PageAnnouncer's region says from now on, each text it takes, and gives them once the page has settled. */
export function recordPageAnnouncer(): () => Promise<string[]> {
    const region = document.querySelector('[data-page-announcer]');
    if (region === null) throw new Error('No page announcer');
    const texts: string[] = [];
    const observer = new MutationObserver(() => {
        if (region.textContent) texts.push(region.textContent);
    });
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    return async () => {
        await act(async () => await Promise.resolve());
        return texts;
    };
}
