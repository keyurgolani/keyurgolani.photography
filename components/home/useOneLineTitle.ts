import { useLayoutEffect, type RefObject } from 'react';

/**
 * Marks Home's copy (`data-one-line`) while its title fits one line at its own 12ch, so on a wide screen the title passes
 * the portrait's lane there instead of breaking in two (CatalogHome.module.css). A longer title breaks at the lane, and
 * the portrait stays where it is: a wrapped title's box is as wide as it may be, whatever its lines need, so only a
 * measure tells the two apart. Again when the window changes, and once the fonts are in.
 */
export function useOneLineTitle(copy: RefObject<HTMLElement | null>, title: string) {
  useLayoutEffect(() => {
    let current = true;
    const measure = () => {
      const heading = copy.current?.querySelector('h1');
      if (!current || !copy.current || !heading) return;
      copy.current.toggleAttribute('data-one-line', true);
      const fits = heading.offsetHeight < 1.5 * parseFloat(getComputedStyle(heading).lineHeight);
      copy.current.toggleAttribute('data-one-line', fits);
    };
    measure();
    void document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => {
      current = false;
      window.removeEventListener('resize', measure);
    };
  }, [copy, title]);
}
