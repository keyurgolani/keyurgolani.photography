/**
 * Draws one movement a frame at a time: `draw` gets how far along it is, 0 to
 * 1, eased, and `done` is called after the last frame. The browser's own
 * animation is the clock, with nothing to animate, so it does the easing. For
 * what CSS can't move by itself, such as the size of a mask's hole. It returns
 * a function that stops it where it is, and then nothing more is called.
 */
export function glide(element: Element, { ms, ease }: { ms: number; ease: string }, draw: (progress: number) => void, done?: () => void): () => void {
  const clock = element.animate(null, { duration: ms, easing: ease, fill: 'both' });
  // From now, not from the first frame the browser gets to: a slow device would start late.
  clock.startTime = performance.now();
  let frame = requestAnimationFrame(function tick() {
    draw(clock.effect?.getComputedTiming().progress ?? 1);
    if (clock.playState !== 'finished') frame = requestAnimationFrame(tick);
    else {
      clock.cancel();
      done?.();
    }
  });
  return () => {
    cancelAnimationFrame(frame);
    clock.cancel();
  };
}
