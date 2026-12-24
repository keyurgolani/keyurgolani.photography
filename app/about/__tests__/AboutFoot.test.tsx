import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AboutFoot from '../AboutFoot';
import SiteRoutesProvider from '@/components/site/SiteRoutes';

const links = () => within(screen.getByRole('contentinfo')).getAllByRole('link');

describe('AboutFoot', () => {
  it('leads from the end of About to the other two sections, and adds no second navigation landmark', () => {
    render(<AboutFoot />);
    expect(links().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/'],
      ['Work', '/work'],
    ]);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('ends on whose photographs these are, on paper too', () => {
    render(<AboutFoot />);
    expect(screen.getByText('© Keyur Golani')).toHaveAttribute('data-copyright');
    expect(screen.getByRole('contentinfo').lastElementChild).toHaveTextContent('© Keyur Golani');
  });

  it("stays inside #16's preview", () => {
    const base = `/curation/preview/rev_${'a'.repeat(64)}/site`;
    render(
      <SiteRoutesProvider basePath={base}>
        <AboutFoot />
      </SiteRoutesProvider>,
    );
    expect(links().map((link) => link.getAttribute('href'))).toEqual([base, `${base}/work`]);
  });
});
