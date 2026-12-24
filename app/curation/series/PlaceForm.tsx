import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import styles from '../curator.module.css';
import { submitGate } from '../inbox/useHydrated';
import series from './series.module.css';
import { offWhile } from './useOrder';

interface PlaceFormProps {
    /** The photograph, by its place and name. */
    name: string;
    /** Its place, from 0. */
    index: number;
    count: number;
    onMove: (to: number) => void;
    onClose: () => void;
    off: ReturnType<typeof offWhile>;
}

/**
 * Move to position, in a photograph's own row: a number, or First or Last. It opens on the place the photograph has,
 * selected, so typing replaces it. Only the page's own check is said here: the move itself is answered under the list,
 * once this has closed. Escape closes it too.
 */
export default function PlaceForm({ name, index, count, onMove, onClose, off }: PlaceFormProps) {
    const [typed, setTyped] = useState(String(index + 1));
    const [wrong, setWrong] = useState(false);
    const field = useRef<HTMLInputElement>(null);
    useEffect(() => {
        field.current?.focus();
        field.current?.select();
    }, []);
    const go = (to: number) => {
        if (!off['aria-disabled']) onMove(to);
    };
    const closes = {
        onKeyDown: (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        },
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        const to = Number(typed);
        const bad = !Number.isInteger(to) || to < 1 || to > count;
        setWrong(bad);
        if (bad) field.current?.focus();
        else go(to - 1);
    };
    return (
        // noValidate: said by the field, as every refusal here is, rather than by the browser. Mounted by a press, so it's ready at once.
        <form
            className={series.placeForm}
            method="post"
            noValidate
            data-row-form
            aria-label={`Move ${name} to a position`}
            onSubmit={submit}
            {...submitGate(true)}
        >
            <label className={styles.label}>
                Move to position
                <input ref={field} className={styles.control} type="number" name="position" min={1} max={count} step={1} inputMode="numeric" value={typed} onChange={(event) => setTyped(event.target.value)} aria-invalid={wrong || undefined} aria-describedby={wrong ? 'place-error' : undefined} {...closes} />
            </label>
            <button type="submit" className={styles.button} {...off} {...closes}>
                Move
            </button>
            <button type="button" className={styles.button} onClick={() => go(0)} {...off} {...closes}>
                First
            </button>
            <button type="button" className={styles.button} onClick={() => go(count - 1)} {...off} {...closes}>
                Last
            </button>
            {wrong ? (
                <p className={styles.fieldError} id="place-error" data-state="invalid">
                    Type a position from 1 to {count}.
                </p>
            ) : null}
        </form>
    );
}
