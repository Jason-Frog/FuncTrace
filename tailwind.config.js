/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{vue,ts}'],
  theme: {
    extend: {
      colors: {
        'theme-bg': 'var(--color-bg)',
        'theme-panel': 'var(--color-panel)',
        'theme-card': 'var(--color-card)',
        'theme-text': 'var(--color-text)',
        'theme-text-secondary': 'var(--color-text-secondary)',
        'theme-separator': 'var(--color-separator)',
        'theme-accent': 'var(--color-accent)',
      },
      borderRadius: {
        modal: '20px',
        card: '16px',
        control: '12px',
        popover: '14px',
      },
      boxShadow: {
        modal: '0 24px 60px rgba(0, 0, 0, 0.16)',
        card: '0 8px 30px rgba(0, 0, 0, 0.08)',
        popover: '0 6px 20px rgba(0, 0, 0, 0.10)',
      },
      transitionTimingFunction: {
        ios: 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
      transitionDuration: {
        animmin: '150ms',
        animmax: '250ms',
      },
    },
  },
  plugins: [],
};
