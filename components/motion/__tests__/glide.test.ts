import { afterEach, describe, expect, it, vi } from 'vitest';
import { glide } from '../glide';

describe('glide', () => {
  afterEach(() => vi.restoreAllMocks());

  /** An element whose animation is at `clock.progress`, and the frames asked for, run by hand. */
  const stage = () => {
    const clock = { progress: 0 as number | null, playState: 'running', startTime: null as number | null, cancel: vi.fn(), effect: { getComputedTiming: () => ({ progress: clock.progress }) } };
    const element = document.createElement('div');
    const animate = vi.fn(() => clock);
    Object.assign(element, { animate });
    let next: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => ((next = callback), 1));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => void (next = undefined));
    const frame = () => {
      const run = next;
      next = undefined;
      run?.(0);
    };
    return { clock, element, animate, frame, waiting: () => next !== undefined };
  };

  it("draws each frame at the browser's own eased progress, from the moment it's asked, and says when it's done", () => {
    const { clock, element, animate, frame, waiting } = stage();
    const [draw, done] = [vi.fn(), vi.fn()];
    glide(element, { ms: 800, ease: 'ease-out' }, draw, done);
    expect(animate).toHaveBeenCalledWith(null, { duration: 800, easing: 'ease-out', fill: 'both' });
    expect(clock.startTime).toBeLessThanOrEqual(performance.now());
    frame();
    clock.progress = 0.4;
    frame();
    expect(done).not.toHaveBeenCalled();
    Object.assign(clock, { progress: 1, playState: 'finished' });
    frame();
    expect(draw.mock.calls).toEqual([[0], [0.4], [1]]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(waiting()).toBe(false);
  });

  it('stops where it is, and calls nothing more', () => {
    const { clock, element, frame, waiting } = stage();
    const [draw, done] = [vi.fn(), vi.fn()];
    const stop = glide(element, { ms: 800, ease: 'ease-out' }, draw, done);
    frame();
    stop();
    expect(waiting()).toBe(false);
    frame();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    expect(clock.cancel).toHaveBeenCalled();
  });
});
