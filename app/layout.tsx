import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import GlassLight from '@/components/motion/GlassLight';
import '../styles/tokens.css';
import '../styles/surfaces/light-takes-shape.css';
import '../styles/surfaces/chromatic-chapters.css';
import './globals.css';
// After globals: the five themes, and the theme control's button. Both audiences share this one stylesheet, so no
// CSS module of the control's is shared by the visitor and the curator routes (that merged the curator's styles into a
// chunk every visitor page loads).
import '../styles/themes.css';
import '../styles/scroll-grow.css';
import '../styles/cover-travel.css';
import '../styles/glass.css';
import { sans, serif } from './fonts';
import FreshOnReturn from '../components/site/FreshOnReturn';
import OnePress from '../components/site/OnePress';
import PageAnnouncer from '../components/site/PageAnnouncer';
import { ThemeProvider } from '../components/ThemeContext';
import { SUBMIT_GATE_SCRIPT } from '../components/site/submitGateScript';
import { THEME_INIT_SCRIPT } from '../components/site/themeScript';
import { getMetadataBase } from '../lib/site/config';
import { HOME_RETURN_SCRIPT } from '../utils/homeHeroCache';
import LostConnection from '../components/site/LostConnection';
import { SITE_NAME, siteOpenGraph } from '../lib/site/metadata';
// Never rendered here. Next sends the not-found page with every page, and a script the layout already holds isn't sent
// again, so its two client parts live in the layout's scripts: one copy of the menu and the links for the whole site,
// where each page carried its own beside the not-found page's (app/__tests__/lazyImports.test.ts).
import '../components/site/SiteNav';
import '../components/site/StatusHeading';

// Every page renders per request, so the share URLs follow the SITE_URL each server starts with.
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return {
    metadataBase: getMetadataBase(),
    title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
    description: 'Photography portfolio of Keyur Golani.',
    openGraph: siteOpenGraph,
    twitter: { card: 'summary_large_image' },
  };
}

// The browser's own bar follows System's pair: Light's paper on a light device, Dark's (today's) ground on a dark one.
// An explicit choice paints both with its own ground (ThemeProvider).
// The page takes the whole of an iPhone's screen held sideways, notch side included; --site-gutter (styles/tokens.css) keeps
// the words and controls clear of it.
export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ebe5d9' },
    { media: '(prefers-color-scheme: dark)', color: '#080a09' },
  ],
};

/** Without JavaScript nothing in the theme menu could work, so the control isn't shown at all. */
const NO_SCRIPT_THEME_STYLE = '[data-theme-control]{display:none}';

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The server always sends System painting Dark, which is what a visitor without JavaScript sees on a dark device. On a
  // light one they get Light from a stylesheet of its own (scripts/noScriptLight.mjs), first in the body, since it has to
  // come after the page's others. No browser with scripts asks for it. The inline script puts the stored choice and its
  // theme there before first paint, which is why <html> suppresses the hydration warning for its own attributes.
  return (
    <html lang="en" data-theme="dark" data-theme-choice="system" suppressHydrationWarning className={`${serif.variable} ${sans.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Drops a press on a form that opts in until that form has mounted (submitGateScript.ts); inert everywhere else. */}
        <script dangerouslySetInnerHTML={{ __html: SUBMIT_GATE_SCRIPT }} />
        {/* Home, opened again in a tab that has seen its opening, never paints the opening's cover (homeHeroCache.ts). */}
        <script dangerouslySetInnerHTML={{ __html: HOME_RETURN_SCRIPT }} />
        {/* Paper's own styles, which wait for no page and hold none up. */}
        <link rel="stylesheet" href="/print.css" media="print" />
        <noscript>
          <style>{NO_SCRIPT_THEME_STYLE}</style>
        </noscript>
      </head>
      <body className="font-sans">
        <noscript>
          <link rel="stylesheet" href="/no-script-light.css" media="(prefers-color-scheme: light)" />
        </noscript>
        <LostConnection />
        <ThemeProvider>{children}</ThemeProvider>
        {/* After the page, so its effects, which can move focus, run first. */}
        <PageAnnouncer />
        <GlassLight />
        <FreshOnReturn />
        <OnePress />
      </body>
    </html>
  );
}
