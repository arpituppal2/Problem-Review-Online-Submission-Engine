import animate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  // PROSE themes switch on `data-theme`; `dark:` utilities follow that.
  darkMode: ['class', '[data-theme="dark"]'],
  // The app ships its own reset (src/styles/index.css). Tailwind's preflight
  // would reset buttons, inputs and headings a second time and change every
  // legacy surface, so only the utilities are generated.
  corePlugins: { preflight: false },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // Motion scale: 150% of Tailwind's stock timings, so utilities
      // (`animate-spin`, `transition-*`) match the app's scaled motion tokens
      // in client/src/styles/tokens.css.
      transitionDuration: { DEFAULT: '225ms' },
      animation: { spin: 'spin 1.5s linear infinite' },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      // Restored standard geometry aligned with tokens.css:
      // Buttons/inputs 6px, cards/modals 8px, containers 10-12px, pills 9999px.
      borderRadius: {
        none: '0',
        xs: '2px',
        sm: '6px',
        DEFAULT: '6px',
        md: '8px',
        lg: '10px',
        xl: '12px',
        '2xl': '16px',
        '3xl': '24px',
        full: '9999px',
        card: '8px',
        btn: '6px',
        pill: '9999px',
        badge: '9999px',
      },
      colors: {
        // ── Semantic Theme Colors ──────────────────────────────────────
        canvas: 'var(--color-bg, #FFFFFF)',
        surface: 'var(--color-surface, #FFFFFF)',
        'surface-2': 'var(--color-surface-2, #F0F6FB)',
        'surface-offset': 'var(--color-surface-offset, #E7F0F8)',
        hairline: 'var(--color-border, rgba(0, 0, 0, 0.08))',
        navy: '#0A1628',
        'navy-muted': '#2C4A6E',
        'navy-faint': '#4A6B8A',

        // ── UCLA Primary ──────────────────────────────────────────────
        'ucla-blue': '#2774AE', // PANTONE 2383C / RGB 39 116 174
        'ucla-gold': '#FFD100', // PANTONE 109C  / RGB 255 209 0

        // ── UCLA Secondary Blues ──────────────────────────────────────
        'ucla-darkest-blue': '#003B5C', // PANTONE 302C
        'ucla-darker-blue': '#005587', // PANTONE 7692C
        'ucla-navy': '#001628', // Dark-mode surface / sidebar
        'ucla-lighter-blue': '#8BB8E8', // PANTONE 278C
        'ucla-lightest-blue': '#DAEBFE', // PANTONE 2707C

        // ── UCLA Secondary Golds ─────────────────────────────────────
        'ucla-darkest-gold': '#FFB81C', // PANTONE 1235C
        'ucla-darker-gold': '#FFC72C', // PANTONE 123C

        // ── Semantic aliases (use these in components) ────────────────
        'ucla-blue-hover': '#005587', // Darker Blue — hover state on ucla-blue
        'ucla-blue-active': '#003B5C', // Darkest Blue — pressed/active
        'ucla-gold-hover': '#FFC72C', // Darker Gold — hover state on ucla-gold
        'ucla-gold-active': '#FFB81C', // Darkest Gold — pressed/active

        // ── shadcn/ui semantic tokens ────────────────────────────────
        // Mapped onto PROSE's own theme variables so a shadcn component
        // (bg-popover, text-foreground, border-border…) follows the shell,
        // the reading theme and the appearance switch instead of carrying a
        // second palette. Never add raw colors here.
        background: 'var(--panel)',
        foreground: 'var(--t1)',
        border: 'var(--line)',
        input: 'var(--line)',
        ring: 'var(--accent)',
        card: {
          DEFAULT: 'var(--raised)',
          foreground: 'var(--t1)',
        },
        popover: {
          DEFAULT: 'var(--raised)',
          foreground: 'var(--t1)',
        },
        primary: {
          DEFAULT: 'var(--accent)',
          foreground: 'var(--on-accent)',
        },
        secondary: {
          DEFAULT: 'var(--hover)',
          foreground: 'var(--t1)',
        },
        muted: {
          DEFAULT: 'var(--hover)',
          foreground: 'var(--t3)',
        },
        accent: {
          DEFAULT: 'var(--hover)',
          foreground: 'var(--t1)',
        },
        destructive: {
          DEFAULT: 'var(--bad)',
          foreground: '#ffffff',
        },
        raised: 'var(--raised)',
        hover: 'var(--hover)',
        ink: 'var(--ink)',
        'on-ink': 'var(--on-ink)',
        scrim: 'var(--scrim)',
        ok: 'var(--ok)',
        'ok-soft': 'var(--ok-soft)',
        warn: 'var(--warn)',
        'warn-soft': 'var(--warn-soft)',
        bad: 'var(--bad)',
        'bad-soft': 'var(--bad-soft)',
      },
      // `ring-2` paints with the accent, not Tailwind's stock blue.
      ringColor: { DEFAULT: 'var(--accent)' },
    },
  },
  plugins: [animate],
};
