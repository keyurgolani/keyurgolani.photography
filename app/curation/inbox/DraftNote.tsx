import styles from '../curator.module.css';

/** Shown while a form holds something nothing has saved yet, which journey.ts keeps for this tab. */
export default function DraftNote() {
    return (
        <p className={styles.hint} data-draft="kept">
            Not saved yet. Kept in this tab.
        </p>
    );
}
