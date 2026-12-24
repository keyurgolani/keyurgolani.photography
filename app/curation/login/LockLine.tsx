import styles from './login.module.css';

/** The minute it's over by, as this browser writes the time. */
const clock = (at: number) => new Date(Math.ceil(at / 60_000) * 60_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What the lock says under the field: how long is left in the server's HTML, then the time it ends, then that it has. */
export default function LockLine({ lockedFor, locked, endsAt }: { lockedFor: number; locked: boolean; endsAt: number | null }) {
  if (!locked) {
    return (
      <p id="curator-login-notice" className={styles.refusal} role="alert" data-notice="lock-over">
        You can sign in again now. If those five wrong tries weren&apos;t yours, someone else can reach the curator.
      </p>
    );
  }
  const minutes = Math.max(1, Math.ceil(lockedFor / 60_000));
  const left = endsAt === null ? (minutes === 1 ? 'for about one more minute' : `for about ${minutes} more minutes`) : `until ${clock(endsAt)}`;
  return (
    <p id="curator-login-notice" className={styles.refusal} role="alert" data-notice="locked">
      Sign-in is paused {left}, after five wrong passphrases. Until then no passphrase is checked, the right one included. Restarting curator on the server also
      ends it: reload this page after that. If those tries weren&apos;t yours, someone else can reach the curator.
    </p>
  );
}
