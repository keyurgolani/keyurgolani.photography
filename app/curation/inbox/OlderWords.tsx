import styles from '../curator.module.css';

/**
 * What was typed on a record before it changed and never saved (journey.ts), above the field it was typed in. It's
 * never put in by itself, since the record may hold something newer; the curator puts it in, or lets it go.
 */
export default function OlderWords({ words, record, onUse, onDiscard, off }: { words: readonly string[]; record: string; onUse: (text: string) => void; onDiscard: (text: string) => void; off?: { 'aria-disabled'?: true } }) {
    return words.map((text) => (
        <div key={text} className={styles.notice} role="group" aria-label={`Typed before the ${record} changed`} data-tone="change" data-state="older-words">
            <p>You typed this before the {record} changed:</p>
            <p>{text}</p>
            <div className={styles.actions}>
                <button type="button" className={styles.button} onClick={() => onDiscard(text)} {...off}>
                    Discard
                </button>
                <button type="button" className={styles.button} onClick={() => onUse(text)} {...off}>
                    Use these words
                </button>
            </div>
        </div>
    ));
}
