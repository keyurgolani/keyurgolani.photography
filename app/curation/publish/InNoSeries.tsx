import styles from './publish.module.css';

/** The approved photographs no publish takes, since no series holds them, with the way to them in the Inbox. Nothing when there are none. */
export default function InNoSeries({ count }: { count: number }) {
    if (count === 0) return null;
    return (
        <p className={styles.lead}>
            {count === 1 ? '1 approved photograph is in no series, so publishing leaves it out.' : `${count} approved photographs are in no series, so publishing leaves them out.`}{' '}
            <a className={styles.inlineLink} href="/curation/inbox?status=no-series">
                {count === 1 ? 'Put it in a series' : 'Put them in a series'}
            </a>
        </p>
    );
}
