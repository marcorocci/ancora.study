import type { Config } from 'tailwindcss';
import tokens from '../docs/design/tokens.json';

const spaceMap: Record<string, string> = {
  '0': '0px',
  px: '1px',
  '1': `${tokens.space[0]}px`,   // 4px
  '1.5': `${tokens.space[1]}px`, // 6px
  '2': `${tokens.space[2]}px`,   // 8px
  '2.5': `${tokens.space[3]}px`, // 10px
  '3': `${tokens.space[4]}px`,   // 12px
  '3.5': `${tokens.space[5]}px`, // 14px
  '4': `${tokens.space[6]}px`,   // 16px
  '5': `${tokens.space[7]}px`,   // 20px
  '6': `${tokens.space[8]}px`,   // 24px
  '7': `${tokens.space[9]}px`,   // 28px
  '8': `${tokens.space[10]}px`,  // 32px
  '9': '36px',
  '10': `${tokens.space[11]}px`, // 40px
  '11': '44px',
  '12': '48px',
  '14': '56px',
  '16': '64px',
  '20': '80px',
  '24': '96px',
  '32': '128px',
  '36': '144px',
  '40': '160px',
  touch: tokens.size['touch-min'],
  header: tokens.size.header,
  tabbar: tokens.size.tabbar,
};

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    screens: {
      sidebar: tokens.breakpoint.sidebar,
      desktop: tokens.breakpoint.desktop,
    },
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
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
        dark: 'var(--color-text-on-amber)',
      },
      success: 'var(--color-success)',
      danger: {
        DEFAULT: 'var(--color-danger)',
        border: 'var(--color-danger-border)',
      },
      selection: 'var(--color-selection)',
      overlay: 'var(--color-overlay)',
      highlight: {
        yellow: {
          solid: tokens.color.highlight.yellow.solid,
          bg: 'var(--color-highlight-yellow-bg)',
        },
        green: {
          solid: tokens.color.highlight.green.solid,
          bg: 'var(--color-highlight-green-bg)',
        },
        blue: {
          solid: tokens.color.highlight.blue.solid,
          bg: 'var(--color-highlight-blue-bg)',
        },
        pink: {
          solid: tokens.color.highlight.pink.solid,
          bg: 'var(--color-highlight-pink-bg)',
        },
      },
    },
    fontFamily: {
      ui: [tokens.font.ui.family],
      reading: [tokens.font.reading.family],
    },
    fontSize: {
      xs: [tokens.fontSize.xs, { lineHeight: String(tokens.lineHeight.ui) }],
      sm: [tokens.fontSize.sm, { lineHeight: String(tokens.lineHeight.ui) }],
      'base-sm': [tokens.fontSize['base-sm'], { lineHeight: String(tokens.lineHeight.ui) }],
      base: [tokens.fontSize.base, { lineHeight: String(tokens.lineHeight.ui) }],
      md: [tokens.fontSize.md, { lineHeight: String(tokens.lineHeight.ui) }],
      lg: [tokens.fontSize.lg, { lineHeight: String(tokens.lineHeight.ui) }],
      xl: [tokens.fontSize.xl, { lineHeight: String(tokens.lineHeight.ui) }],
      '2xl': [tokens.fontSize['2xl'], { lineHeight: '1.3' }],
      '3xl': [tokens.fontSize['3xl'], { lineHeight: '1.25' }],
      '4xl': [tokens.fontSize['4xl'], { lineHeight: '1.2' }],
      '5xl': [tokens.fontSize['5xl'], { lineHeight: '1.18' }],
      '6xl': [tokens.fontSize['6xl'], { lineHeight: '1.15' }],
      'reading-phone': [
        tokens.fontSize['reading-phone'],
        { lineHeight: String(tokens.lineHeight['reading-phone']) },
      ],
      'reading-desktop': [
        tokens.fontSize['reading-desktop'],
        { lineHeight: String(tokens.lineHeight['reading-desktop']) },
      ],
    },
    spacing: spaceMap,
    borderRadius: {
      none: '0px',
      xs: '4px',
      sm: tokens.radius.sm,
      md: tokens.radius.md,
      lg: tokens.radius.lg,
      xl: tokens.radius.xl,
      sheet: tokens.radius.sheet,
      pill: tokens.radius.pill,
      full: '9999px',
    },
    boxShadow: {
      none: 'none',
      card: tokens.shadow.card,
      raised: tokens.shadow.raised,
      floating: tokens.shadow.floating,
      sheet: tokens.shadow.sheet,
    },
    extend: {
      minHeight: {
        touch: tokens.size['touch-min'],
        header: tokens.size.header,
        tabbar: tokens.size.tabbar,
      },
      minWidth: {
        touch: tokens.size['touch-min'],
      },
      maxWidth: {
        phone: tokens.size['phone-reference-width'],
        reading: tokens.size['reading-column-max'],
        sidebar: '248px',
        'ai-panel': '440px',
      },
    },
  },
  plugins: [],
};

export default config;
