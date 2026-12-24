import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import * as nextHeaders from 'next/dist/client/components/app-router-headers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LostConnection, { WAITING_TEXT } from '../LostConnection';
import { holdPage } from '../pageRequests';

// A page's request that fails with the connection gone waits for it instead of reaching Next, which would load the
// address in full and leave the visitor on the browser's error page.

const navigation = vi.hoisted(() => ({ pathname: '/work' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

const page = { headers: { [nextHeaders.RSC_HEADER]: '1' } };
const gone = () => Promise.reject(new TypeError('Failed to fetch'));
const network = vi.fn<typeof fetch>();
const notice = () => document.querySelector('[data-offline-notice]');
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
let online = true;
const go = (connected: boolean) => {
  online = connected;
  return act(async () => {
    window.dispatchEvent(new Event(connected ? 'online' : 'offline'));
  });
};

describe('LostConnection', () => {
  const before = window.fetch;
  beforeEach(() => {
    vi.useFakeTimers();
    online = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    navigation.pathname = '/work';
    window.history.replaceState({}, '', '/work');
    network.mockReset();
    window.fetch = network;
  });
  afterEach(() => {
    vi.useRealTimers();
    window.fetch = before;
  });

  it('keeps a pressed page waiting while offline, says so, and asks again when the connection returns', async () => {
    render(<LostConnection />);
    await go(false);
    network.mockImplementationOnce(gone);
    const answer = window.fetch('/work/harbor?_rsc=1', page);
    await advance(300);
    expect(notice()).toHaveTextContent(WAITING_TEXT);
    expect(screen.getByRole('status')).toHaveTextContent(WAITING_TEXT);
    expect(network).toHaveBeenCalledTimes(1);
    network.mockResolvedValueOnce(new Response('page'));
    await go(true);
    expect(await (await answer).text()).toBe('page');
    await advance(0);
    expect(notice()).toBeNull();
  });

  /** An answer whose first half comes, and then nothing: `cut` ends it as a lost connection does. */
  const half = () => {
    let cut = () => {};
    const body = new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('pa'));
        cut = () => stream.error(new TypeError('network error'));
      },
    });
    return { response: new Response(body), cut: () => cut() };
  };

  it('fails an answer cut off half way only once the connection is back, when a full load of the page works', async () => {
    render(<LostConnection />);
    const { response, cut } = half();
    network.mockResolvedValueOnce(response);
    const failed = vi.fn();
    void window.fetch('/work/harbor', page).then((answer) => answer.text()).catch(failed);
    await advance(0);
    cut();
    await go(false);
    await advance(5000);
    expect(notice()).not.toBeNull();
    expect(failed).not.toHaveBeenCalled();
    await go(true);
    await advance(0);
    expect(failed).toHaveBeenCalledOnce();
  });

  it('holds a page that waited until it is let go, and no other', async () => {
    render(<LostConnection />);
    const release = holdPage('/work/harbor/photo/ph_2');
    await go(false);
    network.mockImplementation(gone);
    const [mine, other] = [vi.fn(), vi.fn()];
    void window.fetch('/work/harbor/photo/ph_2?_rsc=1', page).then(mine);
    void window.fetch('/about', page).then(other);
    await advance(300);
    network.mockImplementation(async () => new Response('page'));
    await go(true);
    await advance(20_000);
    expect(other).toHaveBeenCalledOnce();
    expect(mine).not.toHaveBeenCalled();
    release();
    await advance(0);
    expect(mine).toHaveBeenCalledOnce();
  });

  it('never fails one the visitor has turned away from', async () => {
    render(<LostConnection />);
    const { response, cut } = half();
    network.mockResolvedValueOnce(response);
    const failed = vi.fn();
    void window.fetch('/work/harbor', page).then((answer) => answer.text()).catch(failed);
    await advance(0);
    cut();
    await go(false);
    network.mockResolvedValue(new Response('page'));
    void window.fetch('/about', page);
    await go(true);
    await advance(1000);
    expect(failed).not.toHaveBeenCalled();
  });

  it('asks once more with the connection there, then lets Next load the address', async () => {
    render(<LostConnection />);
    network.mockImplementation(gone);
    const answer = expect(window.fetch('/work/harbor', page)).rejects.toThrow('Failed to fetch');
    await advance(600);
    await answer;
    expect(network).toHaveBeenCalledTimes(2);
    expect(notice()).toBeNull();
  });

  it.each([
    ['a page asked for ahead', { headers: { ...page.headers, [nextHeaders.NEXT_ROUTER_PREFETCH_HEADER]: '1' } }],
    ["a page's part asked for ahead", { headers: { ...page.headers, [nextHeaders.NEXT_ROUTER_SEGMENT_PREFETCH_HEADER]: '/_tree' } }],
    ["a curator's action", { method: 'POST', headers: { [nextHeaders.ACTION_HEADER]: 'a' } }],
    ['anything else', undefined],
  ])('leaves %s alone', async (_, init) => {
    render(<LostConnection />);
    online = false;
    network.mockImplementationOnce(gone);
    await expect(window.fetch('/work/harbor', init)).rejects.toThrow('Failed to fetch');
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("says nothing for a page that refreshes itself, or a move between photographs, which has its own words", async () => {
    navigation.pathname = '/work/a/photo/ph_1';
    window.history.replaceState({}, '', navigation.pathname);
    render(<LostConnection />);
    await go(false);
    network.mockImplementation(gone);
    void window.fetch('/work/a/photo/ph_1', page);
    void window.fetch('/work/a/photo/ph_2', page);
    await advance(300);
    expect(notice()).toBeNull();
    void window.fetch('/work/b', page);
    await advance(300);
    expect(notice()).not.toBeNull();
    network.mockResolvedValue(new Response('page'));
    await go(true);
  });

  /** A whole page asked for ahead, as the Viewer does for its neighbours: only its priority tells it from a press. */
  const ahead = { ...page, priority: 'low' } as RequestInit;

  it('leaves a page asked for ahead to Next: it waits for nothing, and nothing says it was chosen', async () => {
    render(<LostConnection />);
    await go(false);
    network.mockImplementation(gone);
    const failed = vi.fn();
    void window.fetch('/work/harbor/photo/ph_2', ahead).catch(failed);
    await advance(300);
    expect(failed).toHaveBeenCalledOnce();
    expect(notice()).toBeNull();
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('and one never takes the place of the page the visitor chose', async () => {
    render(<LostConnection />);
    const { response, cut } = half();
    network.mockResolvedValueOnce(response);
    const failed = vi.fn();
    void window.fetch('/work/harbor', page).then((answer) => answer.text()).catch(failed);
    await advance(0);
    network.mockResolvedValueOnce(new Response('page'));
    void window.fetch('/work/harbor/photo/ph_2', ahead);
    cut();
    await go(false);
    await advance(300);
    await go(true);
    await advance(0);
    expect(failed).toHaveBeenCalledOnce();
  });

  it("reads the priority Next's own prefetches carry, and its navigations don't", () => {
    const source = (file: string) => readFileSync(`node_modules/next/dist/client/components/${file}.js`, 'utf8');
    expect(source('segment-cache/cache')).toMatch(/async function fetchPrefetchResponse\(url, headers\) \{\s+const fetchPriority = 'low';/);
    expect(source('router-reducer/fetch-server-response')).toMatch(/createFetch\)?\(url, headers, 'auto', true/);
    expect(source('router-reducer/fetch-server-response')).toContain('priority: fetchPriority || undefined');
  });

  it('goes once the visitor is on another page', async () => {
    const view = render(<LostConnection />);
    await go(false);
    network.mockImplementationOnce(gone);
    void window.fetch('/work/harbor', page);
    await advance(300);
    navigation.pathname = '/';
    view.rerender(<LostConnection />);
    await advance(0);
    expect(notice()).toBeNull();
    network.mockResolvedValue(new Response('page'));
    await go(true);
  });

  it("isn't on the curator's pages, which say it their own way", () => {
    navigation.pathname = '/curation/inbox';
    const { container } = render(<LostConnection />);
    expect(container).toBeEmptyDOMElement();
  });
});
