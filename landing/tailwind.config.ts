import type { Config } from 'tailwindcss';
import tokens from '../docs/design/tokens.json';

const config: Config = {
  darkMode: 'class',
  content: [
    './index.html',
    './privacy.html',
    './cookie-policy.html',
    './terms.html',
    './en/**/*.html',
    './src/**/*.{ts,mjs}',
    './scripts/generate-html.mjs',
  ],
  theme: {
    extend: {
      screens: {
        sidebar: tokens.breakpoint.sidebar,
        desktop: tokens.breakpoint.desktop,
      },
      colors: {
        ink: {
          DEFAULT: 'var(--color-ink)',
          solid: 'var(--color-ink-solid)',
          hover: 'var(--color-ink-hover)',
          tint: 'var(--color-ink-tint)',
        },
        'on-ink': {
          DEFAULT: 'var(--color-on-ink)',
          muted: 'var(--color-on-ink-muted)',
        },
        amber: {
          DEFAULT: 'var(--color-amber)',
          tint: 'var(--color-amber-tint)',
          text: 'var(--color-amber-text)',
        },
        paper: 'var(--color-paper)',
        surface: {
          DEFAULT: 'var(--color-surface)',
          muted: 'var(--color-surface-muted)',
        },
        border: {
          DEFAULT: 'var(--color-border)',
          strong: 'var(--color-border-strong)',
        },
        divider: 'var(--color-divider)',
        text: {
          DEFAULT: 'var(--color-text)',
          muted: 'var(--color-text-muted)',
        },
        success: 'var(--color-success)',
        danger: {
          DEFAULT: 'var(--color-danger)',
          border: 'var(--color-danger-border)',
        },
      },
      fontFamily: {
        ui: [tokens.font.ui.family],
        reading: [tokens.font.reading.family],
      },
      minHeight: {
        touch: tokens.size['touch-min'],
      },
      minWidth: {
        touch: tokens.size['touch-min'],
      },
      boxShadow: {
        card: tokens.shadow.card,
        raised: tokens.shadow.raised,
        floating: tokens.shadow.floating,
      },
    },
  },
  plugins: [],
};

export default config;
