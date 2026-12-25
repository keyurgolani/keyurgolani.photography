import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TONE_SETTLE_MS, useCopyTone } from '../useCopyTone';

const tone = vi.hoisted(() => ({ next: 'dark' as 'dark' | 'light' | null, calls: 0, resolvers: [] as Array<(value: 'dark' | 'light' | null) => void>, held: false, signals: [] as Array<AbortSignal | undefined> }));
vi.mock('../../badgePlace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../badgePlace')>();
  return {
    ...actual,
    copyTone: (_image: HTMLImageElement, _copy: unknown, options?: { signal?: AbortSignal }) => {
      tone.calls += 1;
      tone.signals.push(options?.signal);
      if (tone.held) return new Promise((resolve) => tone.resolvers.push(resolve));
      return Promise.resolve(tone.next);
    },
  };
});

function Slides({ shown, loaded, contain }: { shown?: string; loaded: boolean; contain?: string }) {
  const carousel = useRef<HTMLDivElement>(null);
  useCopyTone(carousel, shown, loaded);
  return (
    <div ref={carousel}>
      {/* A tone is kept per photograph for the tab, so a test that starts with none takes one no other test measures. */}
      {['a', 'b', 'new-1', 'new-2', 'new-3'].map((id) => (
        <div key={id} data-photo-id={id} data-crop={id === contain ? 'contain' : 'cover'} aria-hidden={id !== shown}>
          <img alt="" src={`/${id}.webp`} />
        </div>
      ))}
    </div>
  );
}

const home = (shown: string | undefined, loaded: boolean, story = true, contain?: string) => (
  <main data-testid="home">
    {story && (
      <div data-chrome-region="story">
        <h1>Coastline, early</h1>
      </div>
    )}
    <Slides shown={shown} loaded={loaded} contain={contain} />
  </main>
);

describe('useCopyTone', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    tone.calls = 0;
    tone.held = false;
    tone.resolvers = [];
    tone.signals = [];
  });

  const withBoxes = () =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 40, top: 480, right: 600, bottom: 720, width: 560, height: 240, x: 40, y: 480, toJSON: () => ({}) });

  it("measures nothing over a contain slide, which leaves the theme's own scrim, and measures again once a cover one is on screen (B7 review)", async () => {
    withBoxes();
    tone.next = 'dark';
    const view = render(home('a', true, true, 'a'));
    const root = view.getByTestId('home');
    await act(async () => undefined);
    // Its sampler reads the photograph as if it covered the box, but a contain one leaves the mat under part of the copy.
    expect(tone.calls).toBe(0);
    expect(root.hasAttribute('data-copy-tone')).toBe(false);
    view.rerender(home('b', true, true, 'a'));
    await act(async () => undefined);
    expect(root.getAttribute('data-copy-tone')).toBe('dark');
    // Back to the contain one: the cover photograph's tone doesn't stay over it.
    view.rerender(home('a', true, true, 'a'));
    await act(async () => undefined);
    expect(root.hasAttribute('data-copy-tone')).toBe(false);
  });

  it('drops the tone at once when the window turns so that the photograph is shown whole, and measures again when it fills it', async () => {
    withBoxes();
    tone.next = 'dark';
    const view = render(home('b', true));
    const root = view.getByTestId('home');
    await act(async () => undefined);
    expect(root).toHaveAttribute('data-copy-tone', 'dark');
    const image = view.container.querySelector<HTMLElement>('[data-photo-id="b"] img')!;
    const read = window.getComputedStyle;
    let fit = 'contain';
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => (element === image ? ({ objectFit: fit, objectPosition: '50% 50%' } as CSSStyleDeclaration) : read(element)));
    window.dispatchEvent(new Event('resize'));
    expect(root).not.toHaveAttribute('data-copy-tone');
    fit = 'cover';
    vi.useFakeTimers();
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(TONE_SETTLE_MS);
    vi.useRealTimers();
    await act(async () => undefined);
    expect(root).toHaveAttribute('data-copy-tone', 'dark');
  });

  it('turns halfway through a crossfade between a photograph shown whole and one that fills the screen, never on the bare ground', async () => {
    withBoxes();
    tone.next = 'dark';
    const view = render(home('a', true, true, 'a'));
    const root = view.getByTestId('home');
    await act(async () => undefined);
    for (const slide of view.container.querySelectorAll<HTMLElement>('[data-photo-id]')) slide.style.transitionDuration = '0.6s';
    vi.useFakeTimers();
    view.rerender(home('b', true, true, 'a'));
    await act(async () => undefined);
    vi.advanceTimersByTime(299);
    expect(root).not.toHaveAttribute('data-copy-tone');
    vi.advanceTimersByTime(1);
    expect(root).toHaveAttribute('data-copy-tone', 'dark');
    vi.useRealTimers();
  });

  describe('the wait for the first measure', () => {
    const wide = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => undefined, removeEventListener: () => undefined }));
    afterEach(() => void vi.unstubAllGlobals());

    it('holds the words from the first paint until the photograph is measured, and not at the next slide', async () => {
      wide(true);
      withBoxes();
      tone.held = true;
      const view = render(home('wait-1', false));
      const root = view.getByTestId('home');
      expect(root).toHaveAttribute('data-copy-wait', 'on');
      view.rerender(home('a', true));
      expect(root).toHaveAttribute('data-copy-wait', 'on');
      await act(async () => tone.resolvers[0]('dark'));
      expect(root).toHaveAttribute('data-copy-tone', 'dark');
      expect(root).not.toHaveAttribute('data-copy-wait');
      view.rerender(home('b', true));
      expect(root).not.toHaveAttribute('data-copy-wait');
    });

    it('fades in words already due, and an ended wait leaves nothing behind', async () => {
      wide(true);
      withBoxes();
      tone.held = true;
      const view = render(home('new-3', true));
      const root = view.getByTestId('home');
      root.dataset.interfaceState = 'interactive';
      await act(async () => tone.resolvers[0]('light'));
      expect(root).toHaveAttribute('data-copy-wait', 'over');
      root.querySelector('[data-chrome-region="story"]')!.dispatchEvent(new Event('animationend', { bubbles: true }));
      expect(root).not.toHaveAttribute('data-copy-wait');
    });

    it('never starts on an upright phone, whose words stand on the ground', () => {
      wide(false);
      const view = render(home('wait-2', false));
      expect(view.getByTestId('home')).not.toHaveAttribute('data-copy-wait');
    });
  });

  it('coming back starts in the tone the photograph had, before it is measured again', async () => {
    withBoxes();
    tone.next = 'dark';
    const first = render(home('new-2', false));
    expect(first.getByTestId('home').hasAttribute('data-copy-tone')).toBe(false);
    first.rerender(home('b', true));
    await act(async () => undefined);
    first.unmount();
    tone.calls = 0;
    const second = render(home('b', false));
    expect(tone.calls).toBe(0);
    expect(second.getByTestId('home').getAttribute('data-copy-tone')).toBe('dark');
  });

  it("keeps its tone when the image can't be read now, and measures again once the image loads its new source (M5)", async () => {
    withBoxes();
    tone.next = 'dark';
    const view = render(home('a', true));
    const root = view.getByTestId('home');
    await act(async () => undefined);
    expect(root.getAttribute('data-copy-tone')).toBe('dark');
    // A rotation picks a larger candidate: mid-swap the image can't be read, and the tone stays.
    tone.next = null;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => setTimeout(resolve, TONE_SETTLE_MS + 50));
    });
    expect(root.getAttribute('data-copy-tone')).toBe('dark');
    // The new source loads, over a light region now.
    tone.next = 'light';
    await act(async () => {
      view.container.querySelector('[data-photo-id="a"] img')!.dispatchEvent(new Event('load'));
    });
    expect(root.getAttribute('data-copy-tone')).toBe('light');
  });

  it('writes only the newest measure, however the samples resolve (L6)', async () => {
    withBoxes();
    tone.held = true;
    const view = render(home('a', true));
    const root = view.getByTestId('home');
    const image = view.container.querySelector('[data-photo-id="a"] img')!;
    await act(async () => {
      image.dispatchEvent(new Event('load'));
    });
    expect(tone.resolvers.length).toBe(2);
    await act(async () => {
      tone.resolvers[1]('dark');
      tone.resolvers[0]('light');
    });
    expect(root.getAttribute('data-copy-tone')).toBe('dark');
  });

  it('aborts a measure once a newer one starts, and the one in flight when the slide changes or Home goes, so a stale one stops fetching and decoding (#209)', async () => {
    withBoxes();
    tone.held = true;
    const view = render(home('a', true));
    const image = view.container.querySelector('[data-photo-id="a"] img')!;
    await act(async () => undefined);
    expect(tone.signals).toHaveLength(1);
    expect(tone.signals[0]?.aborted, 'the first measure, while it is the newest').toBe(false);
    // The image loads a new source: the measure before it is stale.
    await act(async () => {
      image.dispatchEvent(new Event('load'));
    });
    expect(tone.signals).toHaveLength(2);
    expect(tone.signals.map((signal) => signal?.aborted)).toEqual([true, false]);
    // A settled resize supersedes it in turn.
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => setTimeout(resolve, TONE_SETTLE_MS + 50));
    });
    expect(tone.signals.map((signal) => signal?.aborted)).toEqual([true, true, false]);
    // The slide changes: the effect's cleanup aborts the one in flight, and the new slide's measure runs.
    await act(async () => view.rerender(home('b', true)));
    expect(tone.signals.map((signal) => signal?.aborted)).toEqual([true, true, true, false]);
    // Home goes: nothing it started keeps running.
    view.unmount();
    expect(tone.signals).toHaveLength(4);
    expect(tone.signals.every((signal) => signal?.aborted)).toBe(true);
  });

  it("sets the tone on Home's root once the photograph on screen has loaded, again at each slide change, and clears it when Home goes", async () => {
    // jsdom lays nothing out; the copy needs a box to sample under.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 40, top: 480, right: 600, bottom: 720, width: 560, height: 240, x: 40, y: 480, toJSON: () => ({}) });
    tone.next = 'dark';
    const view = render(home('new-1', false));
    const root = view.getByTestId('home');
    expect(root.hasAttribute('data-copy-tone')).toBe(false);
    await act(async () => view.rerender(home('new-1', true)));
    expect(root.getAttribute('data-copy-tone')).toBe('dark');
    tone.next = 'light';
    await act(async () => view.rerender(home('b', true)));
    expect(root.getAttribute('data-copy-tone')).toBe('light');
    view.unmount();
    expect(root.hasAttribute('data-copy-tone')).toBe(false);
  });

  it('turns the links with it at once, not through the fade they have for a pointer', async () => {
    withBoxes();
    const view = render(home('a', false));
    const root = view.getByTestId('home');
    // Whichever it isn't in now, as an earlier test may have measured this photograph.
    root.setAttribute('data-copy-tone', 'light');
    tone.next = 'dark';
    const link = document.createElement('a');
    root.querySelector('[data-chrome-region="story"]')!.append(link);
    // The fade is off when the tone lands and when the new colours are read, then the stylesheet's again.
    const seen: string[] = [];
    const set = root.setAttribute.bind(root);
    root.setAttribute = (name, value) => {
      seen.push(`${name} ${link.style.transition}`);
      set(name, value);
    };
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      if (element === link) seen.push(`read ${root.getAttribute('data-copy-tone')} ${link.style.transition}`);
      return real(element, pseudo);
    });
    await act(async () => view.rerender(home('b', true)));
    expect(seen).toEqual(['data-copy-tone none', 'read dark none']);
    expect(link.style.transition).toBe('');
  });

  it("measures nothing with no copy on the page, so the theme keeps its own scrim", async () => {
    const view = render(home('new-2', true, false));
    await act(async () => undefined);
    expect(view.getByTestId('home').hasAttribute('data-copy-tone')).toBe(false);
    expect(tone.calls).toBe(0);
  });
});
