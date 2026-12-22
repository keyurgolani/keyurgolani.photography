import type { Config } from 'tailwindcss';

const config: Config = {
  content: {
    files: ["./app/**/*.tsx", "./components/**/*.tsx", "!**/__tests__/**"],
    // Classes come from className attributes alone. By default every word in a file counts, so a comment or a string that
    // says "ring", "table" or "container" puts that utility's rules on every page. Only className="…" and className={`…`}
    // are read, so write a utility in one of those.
    extract: {
      tsx: (source) => [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].flatMap(([, plain = '', template = '']) => (plain || template).split(/[\s'"`${}]+/)),
    },
  },
  // Nothing here uses these, and each puts its variables on every element of every page.
  corePlugins: {
    borderSpacing: false,
    boxShadow: false,
    boxShadowColor: false,
    contain: false,
    filter: false,
    backdropFilter: false,
    fontVariantNumeric: false,
    gradientColorStops: false,
    ringWidth: false,
    rotate: false,
    scale: false,
    scrollSnapType: false,
    skew: false,
    touchAction: false,
    transform: false,
    translate: false,
  },
  // Dark is today's site, and Black is dark too, so the legacy dark: variants apply in both.
  darkMode: ['variant', ['&:is([data-theme="dark"] *)', '&:is([data-theme="black"] *)']],
  // Wraps every hover: and group-hover: utility in (hover: hover) and (pointer: fine), so a tap never leaves hover styles behind.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      screens: {
        '3xl': '1920px',
        '4xl': '2560px',
      },
      colors: {
        background: "var(--background-color)",
        primary: "var(--primary-color)",
        secondary: "var(--secondary-color)",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "sans-serif"],
        serif: ["var(--font-serif)", "serif"],
        primary: ["var(--font-serif)", "serif"],
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translateY(20px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeInLeft: {
            '0%': { opacity: '0', transform: 'translateX(-20px)' },
            '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        fadeInRight: {
            '0%': { opacity: '0', transform: 'translateX(20px)' },
            '100%': { opacity: '1', transform: 'translateX(0)' },
        }
      },
      animation: {
        'fade-in': 'fadeIn 1s ease-in-out',
        'fade-in-up': 'fadeInUp 0.8s ease-out',
        'fade-in-left': 'fadeInLeft 0.8s ease-out',
        'fade-in-right': 'fadeInRight 0.8s ease-out',
      },
    },
  },
  plugins: [],
};

export default config;
