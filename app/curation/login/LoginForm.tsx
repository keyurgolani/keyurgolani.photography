'use client';

import type { ReactNode } from 'react';
import SameOriginPostForm from '@/components/site/SameOriginPostForm';
import { useMissing } from '../useMissing';
import styles from './login.module.css';

interface LoginFormProps {
  /** The IDs of the lines the field is described by, or undefined for none. */
  describedBy?: string;
  /** The last try was refused. */
  failed: boolean;
  /** What the page says under the field about the last try or the lock, if anything. */
  refusal: ReactNode;
}

/** The sign-in form (page.tsx). It only collects the passphrase and says what the page tells it: the server checks and counts. */
export default function LoginForm({ describedBy, failed, refusal }: LoginFormProps) {
  const { missing, onInvalid, typed } = useMissing();
  return (
    <SameOriginPostForm
      className={styles.form}
      buttonClassName={styles.button}
      alertClassName={styles.refusal}
      alertBeforeButton
      action="/api/curation/login"
      doneAt="/curation"
      submitLabel="Sign in"
      pendingLabel="Signing in…"
    >
      {/* For password managers, which file a passphrase under a username. The login handler reads only `passphrase`. */}
      <input type="text" name="username" autoComplete="username" value="curator" readOnly hidden aria-hidden="true" tabIndex={-1} />
      <label className={styles.label} htmlFor="curator-passphrase">
        Passphrase
      </label>
      {/* autoFocus puts the field, and with it the notice it's described by, first in line for a screen reader on every load. */}
      <input
        className={styles.input}
        id="curator-passphrase"
        name="passphrase"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        onInvalid={onInvalid}
        onInput={typed}
        aria-invalid={failed || missing ? true : undefined}
        aria-describedby={missing ? 'curator-passphrase-missing' : describedBy}
      />
      {/* In place of the last try's answer, which this press has moved on from. */}
      {missing ? (
        <p id="curator-passphrase-missing" className={styles.refusal} role="alert">
          Enter your passphrase.
        </p>
      ) : (
        refusal
      )}
    </SameOriginPostForm>
  );
}
