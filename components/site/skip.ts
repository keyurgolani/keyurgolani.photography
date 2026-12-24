import type { MouseEvent } from 'react';

/**
 * A skip link's press: focus goes to the place its href names, in place. A jump's own history entry lacks Next's state,
 * and would cost a press of Back. Without scripts it's the jump.
 */
export function skip(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault();
  document.getElementById(event.currentTarget.hash.slice(1))?.focus();
}
