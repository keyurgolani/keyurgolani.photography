import type { ComponentProps } from 'react';
import styles from '../curator.module.css';
import { NEW_SERIES_TITLE } from './newSeries';

/** The one field New series… asks for, under the list it was chosen in. */
export default function NewSeriesTitle({ id, error, twin, ...rest }: Omit<ComponentProps<'input'>, 'id'> & { id: string; error: string | null; /** The list has a series of this title already. */ twin: boolean }) {
    return (
        <div className={styles.newSeriesTitle}>
            <label className={styles.label} htmlFor={id}>
                Title of the new series
            </label>
            <input {...rest} id={id} className={styles.control} name={NEW_SERIES_TITLE} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`} />
            {error ? (
                <p className={styles.fieldError} id={`${id}-error`} data-state="invalid">
                    {error}
                </p>
            ) : null}
            <p className={styles.hint} id={`${id}-hint`}>
                {twin ? 'There’s already a series with this title. This makes another.' : 'It’s made as a draft when you press.'}
            </p>
        </div>
    );
}
