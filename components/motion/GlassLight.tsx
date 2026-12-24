'use client';

import { useEffect } from 'react';

/**
 * Tells the glass under a mouse where the pointer is, as --glass-x and --glass-y on it, for the light that trails it
 * (styles/glass.css). The lag is the stylesheet's transition, and so is the choice to show nothing under reduced
 * motion or without a mouse. One passive listener for the page, writing at most once a frame.
 */
export default function GlassLight() {
  useEffect(() => {
    let frame = 0;
    let last: PointerEvent | null = null;
    const write = () => {
      frame = 0;
      const glass = last?.target instanceof Element ? last.target.closest<HTMLElement>('[data-glass]') : null;
      if (!last || !glass) return;
      const box = glass.getBoundingClientRect();
      glass.style.setProperty('--glass-x', `${Math.round(last.clientX - box.left)}px`);
      glass.style.setProperty('--glass-y', `${Math.round(last.clientY - box.top)}px`);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      last = event;
      frame ||= requestAnimationFrame(write);
    };
    document.addEventListener('pointermove', move, { passive: true });
    return () => {
      document.removeEventListener('pointermove', move);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
