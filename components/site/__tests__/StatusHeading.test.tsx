import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import StatusHeading from '../StatusHeading';

afterEach(() => {
  delete document.documentElement.dataset.hydrated;
});

// That the page's name is then said by the heading alone is PageAnnouncer.test.tsx's.
describe('StatusHeading', () => {
  it('takes focus over a page already open', () => {
    document.documentElement.dataset.hydrated = 'true';
    render(<StatusHeading className="">Page not found</StatusHeading>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('leaves the first page alone', () => {
    render(<StatusHeading className="">Page not found</StatusHeading>);
    expect(document.body).toHaveFocus();
  });
});
