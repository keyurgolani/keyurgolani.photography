import styles from '../curator.module.css';

/**
 * What was typed on a record before it changed and never saved (journey.ts), above the field it was typed in. It's
 * never put in by itself, since the record may hold something newer; the curator puts it in, or lets it go. `field`
 * names the field where a form offers this for more than one; `chosen` is for a choice, not words.
 */
interface OlderWordsProps {
    words: readonly string[];
    record: string;
    field?: string;
    chosen?: boolean;
    onUse: (text: string) => void;
    onDiscard: (text: string) => void;
    off?: { 'aria-disabled'?: true };
}

export default function OlderWords({ words, record, field, chosen, onUse, onDiscard, off }: OlderWordsProps) {
    const named = field ? <span className={styles.visuallyHidden}>: {field}</span> : null;
    const did = chosen ? 'chose' : 'typed';
    return words.map((text) => (
        <div key={text} className={styles.notice} role="group" aria-label={`${field ? `The ${field} ${chosen ? 'chosen' : 'typed'}` : 'Typed'} before the ${record} changed`} data-tone="change" data-state="older-words">
            <p>
                You {did} this{field ? ` ${field}` : ''} before the {record} changed:
            </p>
            <p className={styles.olderWords}>{text}</p>
            <div className={styles.actions}>
                <button type="button" className={styles.button} onClick={() => onDiscard(text)} {...off}>
                    Discard{named}
                </button>
                <button type="button" className={styles.button} onClick={() => onUse(text)} {...off}>
                    {chosen ? 'Choose it again' : 'Use these words'}
                    {named}
                </button>
            </div>
        </div>
    ));
}
