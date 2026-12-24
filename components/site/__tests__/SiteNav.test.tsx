import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderInAppRouter } from '@/test/helpers/appRouter';
import SiteNav from '../SiteNav';
import SiteRoutesProvider from '../SiteRoutes';

const navigation = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
}));

const status = vi.hoisted(() => ({ pending: false }));
vi.mock('next/link', async (original) => ({
  ...(await original<typeof import('next/link')>()),
  useLinkStatus: () => status,
}));

vi.mock('@/components/ThemeMenu', () => ({
  default: () => <button type="button">Theme: System (Black now)</button>,
}));

const primary = () => screen.getByRole('navigation', { name: 'Primary' });

describe('SiteNav', () => {
  beforeEach(() => {
    navigation.pathname = '/';
    status.pending = false;
  });

  it('holds the wordmark, Home, Work, About, and the theme control, in that order', () => {
    render(<SiteNav />);
    const names = Array.from(primary().querySelectorAll('a, button')).map(
      (element) => element.getAttribute('aria-label') ?? element.textContent,
    );
    expect(names).toEqual(['KG, Keyur Golani', 'Home', 'Work', 'About', 'Theme: System (Black now)']);
    expect(within(primary()).getByRole('link', { name: 'KG, Keyur Golani' })).toHaveTextContent(/^KG/);
  });

  it('leads with a skip link, which puts focus just past the menu and leaves the address alone', () => {
    render(<SiteNav />);
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip.compareDocumentPosition(primary())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(skip);
    expect(document.activeElement).toBe(document.getElementById('content'));
    expect(primary().compareDocumentPosition(document.activeElement!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(window.location.hash).toBe('');
  });

  it("fetches no link's page on sight, and each on a visitor's intent", () => {
    const router = { prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn() };
    renderInAppRouter(router, <SiteNav />);
    expect(router.prefetch).not.toHaveBeenCalled();
    fireEvent.pointerEnter(screen.getByRole('link', { name: 'Work' }));
    fireEvent.touchStart(screen.getByRole('link', { name: 'About' }));
    fireEvent.focus(screen.getByRole('link', { name: 'KG, Keyur Golani' }));
    expect(router.prefetch.mock.calls.map(([href]) => href)).toEqual(['/work', '/about', '/']);
  });

  it('keeps the wordmark text as separate words, so its visible label sits inside its name', () => {
    render(<SiteNav />);
    // Without the space the text reads "KGKeyur Golani", which axe's label-content-name-mismatch fails.
    expect(within(primary()).getByRole('link', { name: 'KG, Keyur Golani' }).textContent).toBe('KG Keyur Golani');
  });

  it.each([
    ['/', 'Home'],
    ['/work', 'Work'],
    ['/work/streets', 'Work'],
    ['/about', 'About'],
  ])('marks the current page on %s', (pathname, current) => {
    navigation.pathname = pathname;
    render(<SiteNav />);
    const marked = within(primary())
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.textContent);
    expect(marked).toEqual([current]);
  });

  it('marks nothing on a path outside the sections', () => {
    navigation.pathname = '/does-not-exist';
    render(<SiteNav />);
    expect(within(primary()).getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toEqual([]);
  });

  it('marks nothing on a page that was not found, even under /work/', () => {
    navigation.pathname = '/work/no-such-series';
    render(<SiteNav lost />);
    expect(within(primary()).getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toEqual([]);
  });

  it('marks a pressed link while its page is on the way, without touching its name or the current page', () => {
    navigation.pathname = '/work';
    const { rerender } = render(<SiteNav />);
    expect(primary().querySelector('[data-pending]')).toBeNull();
    status.pending = true;
    rerender(<SiteNav key="pending" />);
    const about = within(primary()).getByRole('link', { name: 'About' });
    expect(about.querySelector('[data-pending]')).not.toBeNull();
    expect(about).not.toHaveAttribute('aria-current');
    expect(within(primary()).getByRole('link', { name: 'Work' })).toHaveAttribute('aria-current', 'page');
  });

  it('links Work to /work, never the legacy /gallery, and the wordmark to /', () => {
    render(<SiteNav />);
    expect(within(primary()).getByRole('link', { name: 'Work' })).toHaveAttribute('href', '/work');
    expect(primary().querySelector('a[href="/gallery"]')).toBeNull();
    expect(within(primary()).getByRole('link', { name: 'KG, Keyur Golani' })).toHaveAttribute('href', '/');
  });

  it("keeps every link inside #16's preview, and marks the section under its base path", () => {
    const base = `/curation/preview/rev_${'a'.repeat(64)}/site`;
    navigation.pathname = `${base}/work/streets`;
    render(
      <SiteRoutesProvider basePath={base}>
        <SiteNav />
      </SiteRoutesProvider>,
    );
    const links = within(primary()).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([base, base, `${base}/work`, `${base}/about`]);
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page').map((link) => link.textContent)).toEqual(['Work']);
  });

  it.each(['/work', '/about'])('is the same bar on %s: no surface of its own, and no glass', (pathname) => {
    navigation.pathname = pathname;
    render(<SiteNav />);
    expect(primary()).not.toHaveAttribute('data-surface');
    expect(primary()).not.toHaveAttribute('data-glass');
  });
});
