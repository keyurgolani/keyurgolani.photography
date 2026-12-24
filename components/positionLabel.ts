// The one form of a visible position (#4, #7): Home's counter and the Viewer's header. Only a type is
// imported, so any client component and its tests can read it.

import type { CSSProperties } from 'react';

/** `8 / 10`, with no zero in front, as a position reads everywhere else on the site. */
export function positionLabel(position: number, total: number): string {
    return `${position} / ${total}`;
}

/** The total's digits as --digits, for a stylesheet to hold the counter's width, so nothing beside it moves from 9 to 10. */
export function positionRoom(total: number): CSSProperties {
    return { '--digits': String(total).length } as CSSProperties;
}
