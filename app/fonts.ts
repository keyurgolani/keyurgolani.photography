import localFont from 'next/font/local';

// Self-hosted from app/fonts/, whose README names each file's source and version, and how it was cut to the weights
// the site uses: both at 400 and 500, and the sans to 700 for the curator's screens.

export const serif = localFont({
  src: [{ path: './fonts/newsreader/newsreader-latin-wght-400-500-normal.woff2', weight: '400 500', style: 'normal' }],
  variable: '--font-serif',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  // Then Android's own serif, which has no Times (styles/tokens.css).
  fallback: ['Newsreader Stand-in'],
});

export const sans = localFont({
  src: [{ path: './fonts/inter/inter-latin-wght-400-700-normal.woff2', weight: '400 700', style: 'normal' }],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: 'Arial',
});
