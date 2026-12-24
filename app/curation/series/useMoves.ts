import { useRef, useState } from 'react';
import type { Press } from './useOrder';
import { useLatest } from './useTurn';

/** A row on its way, and the place, from 0, its presses add up to. */
interface Going {
    id: string;
    to: number;
}

interface Moves<Row> {
    rows: readonly Row[];
    pending: boolean;
    send: (op: string, sending: () => Press | null) => void;
    sendMore: (op: string, sending: () => Press | null) => void;
    /** The move that takes the row from one place to another, from 0. */
    press: (id: string, from: number, to: number) => Press;
}

/** `list` with the one at `from` at `to`. */
export function movedTo<Row>(list: readonly Row[], from: number, to: number): Row[] {
    const rest = list.filter((_, index) => index !== from);
    return [...rest.slice(0, to), list[from], ...rest.slice(to)];
}

/**
 * Move up, Move down and a place typed, for a list whose every move is one write. The row shows at its new place at once, and presses
 * on it while its move is out are counted, then sent together as one move to where they add up to: on a slow
 * connection five presses are five places, and two writes. A move refused or lost leaves the row where it's stored.
 */
export function useMoves<Row extends { id: string }>(op: string, { rows, pending, send, sendMore, press }: Moves<Row>) {
    const [going, setGoing] = useState<Going | null>(null);
    // The same, for a press that's worked out as it goes.
    const aim = useRef<Going | null>(null);
    const latest = useLatest(rows);
    const from = pending && going ? rows.findIndex((row) => row.id === going.id) : -1;
    const shown = going && from !== -1 ? movedTo(rows, from, Math.min(going.to, rows.length - 1)) : rows;
    return {
        /** The rows as the presses leave them. */
        shown,
        /** The row on its way, whose own buttons still take presses. */
        moving: from === -1 ? null : going!.id,
        /** Any other change of the section's: nothing is on its way then. */
        settle: () => {
            aim.current = null;
            setGoing(null);
        },
        /** One place on, or straight to a place, from 0. Says whether the press counted. */
        move: (id: string, control: 'up' | 'down' | number): boolean => {
            const index = shown.findIndex((row) => row.id === id);
            const to = control === 'up' ? index - 1 : control === 'down' ? index + 1 : control;
            if (index === -1 || to < 0 || to >= shown.length) return false;
            const more = pending;
            if (more && going?.id !== id) return false;
            aim.current = { id, to };
            setGoing(aim.current);
            const work = () => {
                const now = latest.current;
                const at = now.findIndex((row) => row.id === id);
                const end = Math.min(aim.current?.to ?? to, now.length - 1);
                return at === -1 || at === end ? null : press(id, at, end);
            };
            (more ? sendMore : send)(op, work);
            return true;
        },
    };
}
