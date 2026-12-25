'use client';

import { useCallback, useEffect, useRef } from 'react';
import styles from '../curator.module.css';
import { setTicks, TICKED_EVENT } from './ticks';

interface FolderPickProps {
    folder: string;
    /** The IDs of its rows' boxes on this page. */
    boxes: string[];
    /** How many of its rows the list holds, where some are on another page. */
    total?: number;
}

/**
 * A folder's heading over its rows, and one tick for all of them. It isn't the bulk form's, which sends the rows' own
 * boxes, so it only sets those, and shows what they hold: all, some or none.
 */
export default function FolderPick({ folder, boxes, total }: FolderPickProps) {
    const ref = useRef<HTMLInputElement>(null);
    const ids = boxes.join(' ');
    const rows = useCallback(() => ids.split(' ').flatMap((id) => (document.getElementById(id) as HTMLInputElement | null) ?? []), [ids]);
    useEffect(() => {
        const box = ref.current;
        if (box === null) return;
        const show = () => {
            const all = rows();
            const ticked = all.filter((row) => row.checked).length;
            box.checked = all.length > 0 && ticked === all.length;
            box.indeterminate = ticked > 0 && ticked < all.length;
        };
        // Pressed before the page could hear it.
        if (box.checked && !box.dataset.heard) setTicks(rows(), true, box);
        box.dataset.heard = 'yes';
        show();
        document.addEventListener('change', show);
        document.addEventListener(TICKED_EVENT, show);
        return () => {
            document.removeEventListener('change', show);
            document.removeEventListener(TICKED_EVENT, show);
        };
    }, [rows]);
    return (
        <label className={styles.folderPick}>
            <input ref={ref} type="checkbox" className={styles.pickBox} autoComplete="off" onChange={(event) => setTicks(rows(), event.target.checked, event.target)} />
            <span>
                <span className={styles.visuallyHidden}>
                    Select the {boxes.length}
                    {total === undefined ? '' : ' on this page'} in
                </span>{' '}
                {folder}
            </span>
            <span className={styles.folderCount} aria-hidden="true">
                {total === undefined ? boxes.length : `${boxes.length} of ${total}`}
            </span>
        </label>
    );
}
