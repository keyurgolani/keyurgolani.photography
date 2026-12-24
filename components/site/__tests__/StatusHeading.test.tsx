import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import StatusHeading from '../StatusHeading';

/** Next's announcer, in the shape components/viewer/routeAnnouncer.ts describes, holding the page's title. */
let announcer: HTMLElement;
const said = () => announcer.shadowRoot?.firstChild?.textContent;

beforeEach(() => {
  announcer = document.createElement('next-route-announcer');
  const alert = document.createElement('div');
  alert.setAttribute('aria-live', 'assertive');
  alert.append('Page not found');
  announcer.attachShadow({ mode: 'open' }).append(alert);
  document.body.append(announcer);
});

afterEach(() => {
  announcer.remove();
  delete document.documentElement.dataset.hydrated;
});

describe('StatusHeading', () => {
  it('takes focus over a page already open, and keeps the announcer from saying it again until it goes', () => {
    document.documentElement.dataset.hydrated = 'true';
    const { unmount } = render(<StatusHeading className="">Page not found</StatusHeading>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(announcer).toHaveAttribute('aria-hidden', 'true');
    unmount();
    // Let go with nothing in it, so the old name isn't read out as it's shown.
    expect(announcer).not.toHaveAttribute('aria-hidden');
    expect(said()).toBe('');
  });

  it('leaves the first page, and the announcer, alone', () => {
    const { unmount } = render(<StatusHeading className="">Page not found</StatusHeading>);
    expect(document.body).toHaveFocus();
    expect(announcer).not.toHaveAttribute('aria-hidden');
    unmount();
    expect(said()).toBe('Page not found');
  });
});
