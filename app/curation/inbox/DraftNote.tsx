import styles from '../curator.module.css';

/** Shown while a form holds something nothing has saved yet, which journey.ts keeps for this tab. */
export default function DraftNote({ kept }: { kept: boolean }) {
    return (
        <p className={styles.hint} data-draft={kept ? 'kept' : 'unkept'}>
            {kept ? 'Not saved yet. Kept in this tab.' : 'Not saved yet. This browser can’t keep it if you leave the page.'}
        </p>
    );
}
