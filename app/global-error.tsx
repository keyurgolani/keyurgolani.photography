'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { sans, serif } from '@/app/fonts';
import StatusPage from '@/components/site/StatusPage';
import { ERROR_HEADING, ERROR_TITLE, errorCopy } from '@/components/site/errorWords';
import { useOnline } from '@/components/site/onlineStatus';
import { THEME_INIT_SCRIPT } from '@/components/site/themeScript';
import { useStoredChoice } from '@/components/site/useStoredChoice';
import '@/styles/tokens.css';
import './globals.css';
import '@/styles/themes.css';
import styles from './global-error.module.css';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * The root layout itself failed, so this page brings its own html and body,
 * with no ThemeProvider and so no SiteNav: a text wordmark, the error copy,
 * Try again, and a way home. It paints in the visitor's theme from the same
 * inline script as every page, or from useStoredChoice where React renders it
 * on the client and the script never runs.
 */
export default function GlobalError({ reset }: GlobalErrorProps) {
  const router = useRouter();
  const online = useOnline();
  // Rendered on the client, as Next's error shell is, the inline script below never runs; this does its job.
  useStoredChoice();
  const tryAgain = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <html lang="en" data-theme="dark" data-theme-choice="system" suppressHydrationWarning className={`${serif.variable} ${sans.variable}`}>
      <head>
        <title>{ERROR_TITLE}</title>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Paper's own styles, as every page has. */}
        <link rel="stylesheet" href="/print.css" media="print" />
        <noscript>
          <style>{'[data-theme-control]{display:none}'}</style>
        </noscript>
      </head>
      <body className="font-sans">
        <header className={styles.header}>
          <p className={styles.wordmark}>
            <span className={styles.monogram}>KG</span> Keyur Golani
          </p>
        </header>
        <StatusPage
          heading={ERROR_HEADING}
          actions={
            <>
              <button type="button" onClick={tryAgain}>
                Try again
              </button>
              {/* A full load, since the app around this page didn't render. */}
              <a href="/">Go to Home</a>
            </>
          }
        >
          {errorCopy(online)}
        </StatusPage>
      </body>
    </html>
  );
}
