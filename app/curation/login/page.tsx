import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { hasCuratorSession, isPlainLanRequest, requireCuratorLogin } from '@/lib/curation/auth';
import { loginLockedUntil } from '@/lib/curation/auth/login';
import { pageAfterLogin } from '@/lib/curation/auth/policy';
import LoginForm from './LoginForm';
import styles from './login.module.css';
import ThemeMenu from '@/components/ThemeMenu';

/**
 * The curator's login (#14's 14-2): the one curator page that asks for no
 * session. It still gets the flag, the bind and secrets, and the `Host`
 * checks, and the curator headers. Its form posts to /api/curation/login
 * with fetch, so the browser sends the `Origin` that handler checks (see
 * LoginForm and SameOriginPostForm), and that handler answers a wrong
 * passphrase and the lock the same way. So the page decides the lock on its
 * own: while it's on, the page says only that, and when it ends, whatever the last try was, and
 * the button is off until then. It reads nothing from the data root.
 *
 * The other notices come from the query: `failed=1` from the login handler,
 * `signed-out=1` from logout, and `ended=1` from a page read whose session
 * cookie no longer counts. None of them changes what the form posts. `to`
 * does: it names the page asked for, which signing in goes on to when
 * policy.ts lists it (pageAfterLogin()), and nothing else reads it.
 *
 * In LAN mode over plain http (docs/curator.md, From your home network), one
 * plain line under the intro says the page isn't encrypted on this network,
 * and the field is described by it, so a screen reader hears it with the
 * field. It isn't a notice: it's true on every load, so it's no alert or
 * status, and it never shows on loopback or over https.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Sign in to curation', robots: { index: false, follow: false } };

/** LockLine's line has it too. */
const NOTICE_ID = 'curator-login-notice';
const CAVEAT_ID = 'curator-login-caveat';

type Notice = { kind: 'locked'; left: number } | { kind: 'failed' } | { kind: 'ended' } | { kind: 'signed-out' };

function noticeFor(search: Record<string, string | string[] | undefined>, lockedUntil: number | null, now: number): Notice | null {
  if (lockedUntil !== null) return { kind: 'locked', left: lockedUntil - now };
  if (search.failed === '1') return { kind: 'failed' };
  if (search.ended === '1') return { kind: 'ended' };
  if (search['signed-out'] === '1') return { kind: 'signed-out' };
  return null;
}

function NoticeText({ notice }: { notice: Exclude<Notice, { kind: 'locked' }> }) {
  switch (notice.kind) {
    case 'failed':
      return <>That didn&apos;t sign you in. Check the passphrase and try again.</>;
    case 'ended':
      return <>Your session ended. Sign in again.</>;
    case 'signed-out':
      return <>You&apos;re signed out.</>;
  }
}

export default async function CuratorLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireCuratorLogin({ read: true });
  const search = await searchParams;
  const goesTo = pageAfterLogin(search.to);
  if (await hasCuratorSession()) redirect(goesTo);
  const now = Date.now();
  const notice = noticeFor(search, loginLockedUntil(now), now);
  const unencrypted = await isPlainLanRequest();
  const describedBy = [notice ? NOTICE_ID : null, unencrypted ? CAVEAT_ID : null].filter((id) => id !== null).join(' ');
  // A refusal goes under the field, as the Inbox's does, and so does the lock's line, which the form writes; a status
  // line goes above the form.
  const refusal = notice?.kind === 'failed';
  const noticeLine = notice && notice.kind !== 'locked' ? (
    <p id={NOTICE_ID} className={refusal ? styles.refusal : styles.status} role={refusal ? undefined : 'status'} data-notice={notice.kind}>
      <NoticeText notice={notice} />
    </p>
  ) : null;
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.wordmark}>
          <span className={styles.monogram} aria-hidden="true">
            KG
          </span>
          Portfolio curation
        </Link>
        <ThemeMenu placement="curator" />
      </header>
      <main className={styles.main}>
        <div className={styles.body}>
          <h1 className={styles.heading}>Sign in to curation</h1>
          <p className={styles.text}>Enter the passphrase you chose when you set up the curator.</p>
          {unencrypted ? (
            <p id={CAVEAT_ID} className={styles.caveat}>
              This page isn&apos;t encrypted on this network. Anyone on it who watches the traffic can see your passphrase.
            </p>
          ) : null}
          {refusal ? null : noticeLine}
          <LoginForm to={goesTo === '/curation' ? null : String(search.to)} goesTo={goesTo} describedBy={describedBy === '' ? undefined : describedBy} failed={notice?.kind === 'failed'} refusal={refusal ? noticeLine : null} lockedFor={notice?.kind === 'locked' ? notice.left : null} />
        </div>
      </main>
    </div>
  );
}
