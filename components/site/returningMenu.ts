import { useEffect, useState, type RefObject } from 'react';

/**
 * How far up a visitor scrolls before the menu comes: past a finger settling, and past one notch of a wheel, which is
 * also more than a trackpad drifts back as a hand rests on it. And how far down before it goes.
 */
const UP_PX = { finger: 24, wheel: 120 };
const DOWN_PX = 8;

/**
 * Where the menu is: undefined at the page's top, in its own place; `ready` once that has scrolled away, above the
 * screen; `back` over the page; and `away`, sliding out again. SiteNav.module.css places each.
 */
export type MenuPlace = 'ready' | 'back' | 'away' | undefined;

/** Whether the menu's parts stand under one another, as very large text has them. */
const wraps = (nav: HTMLElement) => {
    const boxes = [...nav.querySelectorAll(':scope > *, li')].map((part) => part.getBoundingClientRect()).filter((box) => box.height > 0);
    return Math.max(...boxes.map((box) => box.top)) >= Math.min(...boxes.map((box) => box.bottom));
};

/**
 * Brings the menu back as the visitor scrolls up, anywhere down a long page, and sends it off as they scroll on. Only
 * their own hand brings it: a finger, a wheel or trackpad, or the scrollbar. A link pressed, a key, a window made
 * narrower and a photograph open over the page all move the page too, and none asks for the menu. `room` is the height
 * it leaves at the page's top, which SiteNav keeps, so the page never moves for it. It stays off while the page is
 * pinched, when it would cover most of what the visitor zoomed in on, and off whatever holds the keyboard's focus.
 * Nor does it come where its text is so large that it takes more than one row, a sixth of a phone's screen each time:
 * there it stays at the page's top, a scroll or a Shift+Tab away, and the page's foot has the same links.
 * Focus coming into the menu itself brings it too, and the keyboard's holds it, since a control never has focus unseen.
 */
export function useReturningMenu(menu: RefObject<HTMLElement | null>, on: boolean): { place: MenuPlace; room: number } {
    const [place, setPlace] = useState<MenuPlace>(undefined);
    const [room, setRoom] = useState(0);
    useEffect(() => {
        const nav = menu.current;
        if (!on || !nav) return;
        let now: MenuPlace;
        let last = 0;
        /** Where the scroll last turned round. */
        let turn = 0;
        let frame = 0;
        /** How far up brings it, by what last moved the page. Nothing does until a hand is on it. */
        let reach = Infinity;

        const go = (next: MenuPlace) => {
            // In its own place still, so this is the room it takes there.
            if (!now) setRoom(nav.getBoundingClientRect().height);
            now = next;
            setPlace(next);
        };
        const coversFocus = () => {
            const held = document.activeElement;
            if (!held || held === document.body || nav.contains(held) || !held.matches(':focus-visible')) return false;
            const box = held.getBoundingClientRect();
            return box.height > 0 && box.bottom > 0 && box.top < nav.offsetHeight;
        };
        const read = () => {
            frame = 0;
            // Inside the page's ends: a phone lets both be pulled past, and the spring back isn't a scroll.
            const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
            const step = y - last;
            // The page put somewhere else, by a link or on Back, isn't a scroll either, nor is one no hand made.
            const jumped = Math.abs(step) > window.innerHeight / 2 || (step < 0 && reach === Infinity);
            if (jumped) turn = y;
            else if (step !== 0 && Math.sign(step) !== Math.sign(last - turn)) turn = last;
            last = y;
            if (y === 0 || wraps(nav)) {
                if (now) go(undefined);
            } else if (!now) {
                if (y > nav.offsetHeight) go('ready');
            } else if (now === 'back') {
                if (nav.querySelector(':focus-visible')) return;
                if (y - turn > DOWN_PX || jumped || (window.visualViewport?.scale ?? 1) > 1.01 || coversFocus()) go('away');
            } else if (turn - y > reach && (window.visualViewport?.scale ?? 1) <= 1.01 && !coversFocus()) {
                go('back');
            }
        };
        const ask = () => {
            frame ||= requestAnimationFrame(read);
        };
        const onFocus = (event: FocusEvent) => {
            if (now && now !== 'back' && nav.contains(event.target as Node)) {
                turn = last;
                go('back');
            } else ask();
        };

        const hand = (px: number) => () => {
            reach = document.querySelector('dialog[open]') ? Infinity : px;
        };
        const noHand = () => {
            reach = Infinity;
        };
        let width = window.innerWidth;
        const onResize = () => {
            // Not a phone's own bars coming and going, which change the height alone, mid-scroll.
            if (window.innerWidth !== width) noHand();
            width = window.innerWidth;
            ask();
        };

        const over = new AbortController();
        const quiet = { passive: true, signal: over.signal };
        // On the way down, so nothing on the page can keep one from here. A finger's own comes after its pointer's.
        const first = { ...quiet, capture: true };
        window.addEventListener('wheel', hand(UP_PX.wheel), first);
        window.addEventListener('pointerdown', hand(UP_PX.wheel), first);
        window.addEventListener('touchstart', hand(UP_PX.finger), first);
        window.addEventListener('keydown', noHand, first);
        window.addEventListener('click', noHand, first);
        window.addEventListener('resize', onResize, quiet);
        window.addEventListener('scroll', ask, quiet);
        window.visualViewport?.addEventListener('resize', ask, quiet);
        document.addEventListener('focusin', onFocus, quiet);
        ask();
        return () => {
            over.abort();
            cancelAnimationFrame(frame);
            setPlace(undefined);
        };
    }, [menu, on]);
    return { place, room };
}
