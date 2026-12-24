import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CuratorHeader, { type CuratorScreen } from '../CuratorHeader';

vi.mock('@/components/ThemeMenu', () => ({ default: () => null }));

describe('the curator header', () => {
    // The Inbox showed Preview & publish as dead text after its screen existed: every screen's tab is a link, on every screen.
    it.each<[CuratorScreen, string]>([['inbox', 'Inbox'], ['series', 'Series'], ['publish', 'Preview & publish']])('links all three screens from %s, and marks that one as current', (active, current) => {
        render(<CuratorHeader active={active} />);
        const links = within(screen.getByRole('navigation', { name: 'Curation' })).getAllByRole('link');
        expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
            ['Inbox', '/curation/inbox'],
            ['Series', '/curation/series'],
            ['Preview & publish', '/curation/publish'],
        ]);
        expect(links.filter((link) => link.getAttribute('aria-current') === 'page').map((link) => link.textContent)).toEqual([current]);
    });

    it('has a way to the site that says so', () => {
        render(<CuratorHeader active="inbox" />);
        expect(screen.getByRole('link', { name: 'View site' })).toHaveAttribute('href', '/');
        expect(screen.queryByText(/self-hosted/)).toBeNull();
    });
});
