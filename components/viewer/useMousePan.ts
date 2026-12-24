'use client';

import { useEffect, type RefObject } from 'react';
import { CURRENT_SELECTOR, zoomAt } from './useDoubleTap';
import { STAGE_SELECTOR } from './useSwipe';

/** A press travels this far, in CSS px, before it's a drag, so a click with a shaky hand moves nothing. */
export const DRAG_SLOP = 4;

/**
 * The mouse's own way to what a finger already does on the photograph: a double-click is Zoom at the place clicked, as
 * a double-tap is, and dragging the zoomed photograph moves it. A mouse only: touch and pen keep the browser's pan, the
 * swipe and the double-tap (useSwipe, useDoubleTap). Unzoomed, a drag still does nothing (#178, bug 4). Zoom, its
 * keyboard scroll and the wheel all stay, so nobody needs to drag (WCAG 2.5.7). The photograph's own menu and the
 * browser's drag of it are off, the owner's choice, so neither offers to save it.
 *
 * `toggleRef` is the shell's, kept current by it, and does nothing where Zoom does nothing.
 */
export function useMousePan(rootRef: RefObject<HTMLElement | null>, toggleRef: RefObject<() => void>): void {
    useEffect(() => {
        const root = rootRef.current;
        if (root === null) return;
        let drag: { pointerId: number; stage: HTMLElement; x: number; y: number; left: number; top: number; moving: boolean } | null = null;
        /** Whether the last press was a mouse's: a browser can make a dblclick from two taps too, which are the double-tap's. */
        let mouse = false;

        /** The photograph `event` is on, or null: never the stage's scrollbars, or Retry on one that failed. */
        const photographAt = (event: Event) => (event.target instanceof Element && event.target.closest('button') === null ? event.target.closest<HTMLElement>(CURRENT_SELECTOR) : null);

        const onDown = (event: PointerEvent) => {
            mouse = event.pointerType === 'mouse';
            drag = null;
            const stage = mouse && event.button === 0 ? photographAt(event)?.closest<HTMLElement>(`${STAGE_SELECTOR}[data-zoomed]`) : null;
            if (stage) drag = { pointerId: event.pointerId, stage, x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop, moving: false };
        };
        const onMove = (event: PointerEvent) => {
            if (drag === null || event.pointerId !== drag.pointerId) return;
            const { stage } = drag;
            const [x, y] = [event.clientX - drag.x, event.clientY - drag.y];
            // The button came up unseen, or Escape zoomed out mid-drag.
            if ((event.buttons & 1) === 0 || !stage.hasAttribute('data-zoomed')) {
                drag = null;
                return;
            }
            if (!drag.moving) {
                if (Math.hypot(x, y) < DRAG_SLOP) return;
                drag.moving = true;
                // On the photograph, so the drag goes on past the stage's edge and keeps the closed hand.
                stage.querySelector(CURRENT_SELECTOR)?.setPointerCapture(event.pointerId);
            }
            stage.scrollLeft = drag.left - x;
            stage.scrollTop = drag.top - y;
        };
        const onEnd = (event: PointerEvent) => {
            if (event.pointerId === drag?.pointerId) drag = null;
        };
        // The browser's own drag of the image would take the pointer over, and carry the file out of the page.
        const onDragStart = (event: DragEvent) => {
            if (drag !== null || event.target instanceof HTMLImageElement) event.preventDefault();
        };
        // Nor does the browser offer to save the photograph: a right click or a long press on it, and on nothing else,
        // opens no menu. An iPhone sends no such event, and StoryViewer.module.css's .image asks it the same.
        const onMenu = (event: Event) => {
            if (event.target instanceof HTMLImageElement) event.preventDefault();
        };
        const onDoubleClick = (event: MouseEvent) => {
            if (mouse && event.button === 0 && photographAt(event) !== null) zoomAt(root, toggleRef.current, { x: event.clientX, y: event.clientY });
        };
        root.addEventListener('pointerdown', onDown);
        root.addEventListener('pointermove', onMove);
        root.addEventListener('pointerup', onEnd);
        root.addEventListener('pointercancel', onEnd);
        root.addEventListener('dragstart', onDragStart);
        root.addEventListener('contextmenu', onMenu);
        root.addEventListener('dblclick', onDoubleClick);
        return () => {
            root.removeEventListener('pointerdown', onDown);
            root.removeEventListener('pointermove', onMove);
            root.removeEventListener('pointerup', onEnd);
            root.removeEventListener('pointercancel', onEnd);
            root.removeEventListener('dragstart', onDragStart);
            root.removeEventListener('contextmenu', onMenu);
            root.removeEventListener('dblclick', onDoubleClick);
        };
    }, [rootRef, toggleRef]);
}
