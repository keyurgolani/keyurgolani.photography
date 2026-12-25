import { act, render } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_HOLD_MS } from '@/components/liveMessage';
import PageAnnouncer from '../PageAnnouncer';
import { landing } from '../pageLanding';
import StatusHeading from '../StatusHeading';

const navigation = vi.hoisted(() => ({ pathname: '/work' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

beforeEach(() => {
  vi.useFakeTimers();
  navigation.pathname = '/work';
});
afterEach(() => {
  vi.useRealTimers();
  landing.path = null;
  delete document.documentElement.dataset.hydrated;
});

const tree = (page: ReactNode) => (
  <StrictMode>
    {page}
    <PageAnnouncer />
  </StrictMode>
);
const said = () => document.querySelector('[data-page-announcer]')?.textContent;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const work = <h1>Bodies of work</h1>;

/** Work, loaded, then the page at `pathname`. */
function goTo(pathname: string, page: ReactNode) {
  const view = render(tree(work));
  const go = (to: string, next: ReactNode) => {
    navigation.pathname = to;
    view.rerender(tree(next));
  };
  go(pathname, page);
  return go;
}

describe('PageAnnouncer (#266)', () => {
  it('says nothing for the first page', () => {
    render(tree(work));
    wait(1000);
    expect(said()).toBe('');
  });

  it("says the new page's heading, politely, and lets it go once it's been heard", () => {
    goTo('/work/harbor', <h1>Harbor</h1>);
    expect(said()).toBe('Harbor');
    expect(document.querySelector('[data-page-announcer]')).toHaveAttribute('aria-live', 'polite');
    wait(LIVE_HOLD_MS);
    expect(said()).toBe('');
  });

  it('says the name a page gives itself over its heading', () => {
    goTo('/', <main data-page-name="Home"><h1>Harbor</h1></main>);
    expect(said()).toBe('Home');
  });

  it('leaves a heading that took focus to say it, and says the page after', () => {
    document.documentElement.dataset.hydrated = 'true';
    const go = goTo('/work/gone', <StatusHeading className="">Page not found</StatusHeading>);
    wait(1000);
    expect(document.querySelector('h1')).toHaveFocus();
    expect(said()).toBe('');
    go('/work', <h1 key="work">Bodies of work</h1>);
    expect(said()).toBe('Bodies of work');
  });

  it("leaves the Viewer's opening as a dialog and its moves to the Viewer, and says the series once it closes", () => {
    const go = goTo('/work/harbor', <h1>Harbor</h1>);
    wait(LIVE_HOLD_MS);
    const open = (n: number) => (
      <>
        <h1>Harbor</h1>
        <dialog open data-viewer-mode="modal"><h1 aria-label={`Harbor, photograph ${n} of 3`}>Harbor</h1></dialog>
      </>
    );
    go('/work/harbor/photo/a', open(1));
    wait(1000);
    go('/work/harbor/photo/b', open(2));
    wait(1000);
    expect(said()).toBe('');
    // As it closes, a picture of it flies over the page (openFrom.ts).
    go('/work/harbor', <><h1>Harbor</h1><div aria-hidden="true"><div inert data-viewer-mode="modal" /></div></>);
    expect(said()).toBe('Harbor');
  });

  it("says a photograph's own page when it's come to, and not its moves", () => {
    const own = (n: number) => <main data-viewer-mode="page"><h1 aria-label={`Harbor, photograph ${n} of 3`}>Harbor</h1></main>;
    const go = goTo('/work/harbor/photo/a', own(1));
    expect(said()).toBe('Harbor, photograph 1 of 3');
    wait(LIVE_HOLD_MS);
    go('/work/harbor/photo/b', own(2));
    wait(1000);
    expect(said()).toBe('');
  });

  it("waits for a page that loads in parts, and says nothing of one that's gone by then", () => {
    const go = goTo('/curation/inbox', <p>Loading</p>);
    wait(500);
    expect(said()).toBe('');
    go('/curation/inbox', <h1>Curation inbox</h1>);
    wait(100);
    expect(said()).toBe('Curation inbox');
    wait(LIVE_HOLD_MS);
    go('/work/harbor', <p>Loading</p>);
    go('/about', <h1>About</h1>);
    wait(1000);
    expect(said()).toBe('About');
  });

  it('waits to see where a return puts focus: silent on the heading, said anywhere else', () => {
    landing.path = '/work/harbor';
    const go = goTo('/work/harbor', <h1 tabIndex={-1}>Harbor</h1>);
    wait(500);
    expect(said()).toBe('');
    act(() => document.querySelector('h1')?.focus());
    landing.path = null;
    wait(1000);
    expect(said()).toBe('');

    go('/work', <h1 key="work">Bodies of work</h1>);
    wait(LIVE_HOLD_MS);
    landing.path = '/work/harbor';
    go('/work/harbor', <h1 key="again">Harbor</h1>);
    wait(500);
    expect(said()).toBe('');
    landing.path = null;
    wait(100);
    expect(said()).toBe('Harbor');
  });

  it('never holds back another page for a return the visitor left', () => {
    landing.path = '/work/harbor';
    const go = goTo('/work/harbor', <h1>Harbor</h1>);
    go('/about', <main data-page-name="About"><h1>A curious soul</h1></main>);
    expect(said()).toBe('About');
  });
});
