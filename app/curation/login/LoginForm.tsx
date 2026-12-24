'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import SameOriginPostForm from '@/components/site/SameOriginPostForm';
import { useHydrated } from '../inbox/useHydrated';
import { useMissing } from '../useMissing';
import LockLine from './LockLine';
import styles from './login.module.css';
import { useLock } from './useLock';

interface LoginFormProps {
  /** The name of the page signing in goes on to (policy.ts's pageAfterLogin()), or null for /curation, and that page. */
  to?: string | null;
  goesTo?: string;
  /** The IDs of the lines the field is described by, or undefined for none. */
  describedBy?: string;
  /** The last try was refused. */
  failed: boolean;
  /** What the page says under the field about the last try, if anything. */
  refusal: ReactNode;
  /** How many ms the lock had left as the page was sent, or null when sign-in isn't locked. */
  lockedFor?: number | null;
}

/** The sign-in form (page.tsx). It only collects the passphrase and says what the page tells it: the server checks and counts. */
export default function LoginForm({ to = null, goesTo = '/curation', describedBy, failed, refusal, lockedFor = null }: LoginFormProps) {
  const { locked, endsAt } = useLock(lockedFor);
  const { missing, onInvalid, typed } = useMissing();
  // Seen on this screen only, while it's typed: it's hidden again before it's sent, so nothing that keeps a text field's
  // value, a page gone back to included, finds it as one.
  const [seen, setSeen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const ready = useHydrated();
  const router = useRouter();
  useEffect(() => {
    const form = field.current?.form;
    const hide = () => setSeen(false);
    form?.addEventListener('submit', hide);
    return () => form?.removeEventListener('submit', hide);
  }, []);
  return (
    <SameOriginPostForm
      className={styles.form}
      buttonClassName={styles.button}
      alertClassName={styles.refusal}
      alertBeforeButton
      action="/api/curation/login"
      doneAt={goesTo}
      // A preview whose session ended shows this page in its frame. A wrong passphrase leaves it there, and the preview with it.
      refusedInFrame={(url) => {
        const { pathname, search } = new URL(url);
        router.replace(pathname + search);
        // The page may say the same as last time, or that sign-in is paused now.
        router.refresh();
        field.current?.focus();
      }}
      submitLabel="Sign in"
      pendingLabel="Signing in…"
      closed={locked}
    >
      {/* For password managers, which file a passphrase under a username. The login handler doesn't read it. */}
      <input type="text" name="username" autoComplete="username" value="curator" readOnly hidden aria-hidden="true" tabIndex={-1} />
      {to === null ? null : <input type="hidden" name="to" value={to} />}
      <label className={styles.label} id="curator-passphrase-label" htmlFor="curator-passphrase">
        Passphrase
      </label>
      {/* autoFocus puts the field, and with it the notice it's described by, first in line for a screen reader on every load. During the
          lock it takes neither focus nor typing, since nothing sent is checked, and the lock's line is an alert. */}
      <div className={styles.field}>
        <input
          ref={field}
          className={styles.input}
          id="curator-passphrase"
          name="passphrase"
          type={seen ? 'text' : 'password'}
          autoComplete="current-password"
          // As a text field too, it's never corrected, or sent off to be spell-checked.
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          required
          readOnly={locked}
          autoFocus={!locked}
          onInvalid={onInvalid}
          onInput={typed}
          aria-invalid={failed || missing ? true : undefined}
          aria-describedby={missing ? 'curator-passphrase-missing' : describedBy}
        />
        {ready && !locked ? (
          // mousedown moves the focus, and with it a phone's keyboard, off the field being typed in.
          <button type="button" className={styles.show} aria-describedby="curator-passphrase-label" onMouseDown={(event) => event.preventDefault()} onClick={() => setSeen(!seen)}>
            {seen ? 'Hide' : 'Show'}
          </button>
        ) : null}
      </div>
      {/* In place of the last try's answer, which this press has moved on from. */}
      {missing ? (
        <p id="curator-passphrase-missing" className={styles.refusal} role="alert">
          Enter your passphrase.
        </p>
      ) : (
        refusal
      )}
      {lockedFor === null ? null : <LockLine lockedFor={lockedFor} locked={locked} endsAt={endsAt} />}
    </SameOriginPostForm>
  );
}
