import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import WorkFoot from '../WorkFoot';
import SiteRoutesProvider from '@/components/site/SiteRoutes';

const links = () => within(screen.getByRole('contentinfo')).getAllByRole('link');

describe('WorkFoot', () => {
  it('leads from the end of Work back up, and to the other two sections, and adds no second navigation landmark', () => {
    render(<WorkFoot />);
    expect(links().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Back to top', '#work-title'],
      ['Home', '/'],
      ['About', '/about'],
    ]);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it("stays inside #16's preview", () => {
    const base = `/curation/preview/rev_${'a'.repeat(64)}/site`;
    render(
      <SiteRoutesProvider basePath={base}>
        <WorkFoot />
      </SiteRoutesProvider>,
    );
    expect(links().map((link) => link.getAttribute('href'))).toEqual(['#work-title', base, `${base}/about`]);
  });
});
