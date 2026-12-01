// tailwind.config.js
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx,html}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: 'rgb(var(--color-surface) / <alpha-value>)',
        primary: 'rgb(var(--color-text-primary) / <alpha-value>)',
        neutral: {
          950: 'rgb(var(--color-neutral-950) / <alpha-value>)',
          900: 'rgb(var(--color-neutral-900) / <alpha-value>)',
          800: 'rgb(var(--color-neutral-800) / <alpha-value>)',
          700: 'rgb(var(--color-neutral-700) / <alpha-value>)',
          600: 'rgb(var(--color-neutral-600) / <alpha-value>)',
          500: 'rgb(var(--color-neutral-500) / <alpha-value>)',
          400: 'rgb(var(--color-neutral-400) / <alpha-value>)',
          300: 'rgb(var(--color-neutral-300) / <alpha-value>)',
          200: 'rgb(var(--color-neutral-200) / <alpha-value>)',
          100: 'rgb(var(--color-neutral-100) / <alpha-value>)',
        },
      },
    },
  },
  plugins: []
};
