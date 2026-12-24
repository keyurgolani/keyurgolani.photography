import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SeriesEndLinks from '../SeriesEndLinks';

afterEach(() => vi.restoreAllMocks());

it('goes back up in place: focus on the title, and no new history entry, so a photograph opened next closes onto this page', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    render(
        <>
            <h1 id="series-title">Fixture</h1>
            <SeriesEndLinks workHref="/work" allWork="All bodies of work" />
        </>,
    );
    const entries = window.history.length;
    // fireEvent returns false when the click's default, the jump, was prevented.
    expect(fireEvent.click(screen.getByRole('link', { name: 'Top of the page' }))).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    expect([window.history.length, window.location.hash]).toEqual([entries, '']);
});
