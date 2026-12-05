import type { Config } from 'tailwindcss';

// Tokens from the Figma design system, Direction B (Green-White-Green).
const config: Config = {
  future: { hoverOnlyWhenSupported: true },
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: 'var(--color-bg)',
        surface: 'var(--color-surface)',
        'surface-alt': 'var(--color-surface-alt)',
        ink: 'var(--color-ink)',
        muted: 'var(--color-muted)',
        primary: 'var(--color-primary)',
        'on-primary': 'var(--color-on-primary)',
        lemon: 'var(--color-lemon)',
        coral: 'var(--color-coral)',
        sky: 'var(--color-sky)',
        line: 'var(--color-line)',
        danger: 'var(--color-danger)',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', 'system-ui', 'sans-serif'],
        body: ['"DM Sans Variable"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { btn: '16px', input: '14px', card: '20px', sheet: '28px' },
      fontSize: { caption: ['12px', '16px'], label: ['14px', '20px'], body: ['16px', '24px'], heading: ['18px', '24px'], title: ['24px', '30px'], display: ['32px', '40px'] },
    },
  },
  plugins: [],
};
export default config;
