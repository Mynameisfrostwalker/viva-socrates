/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './client/index.html',
    './client/src/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        paper: {
          DEFAULT: '#F5F1E8',
          bright: '#FAF7F0',
          alt: '#ECE6D9',
          deep: '#E2DAC9',
        },
        ink: {
          DEFAULT: '#141311',
          muted: '#5E584F',
          faint: '#8F887D',
        },
        vermilion: {
          DEFAULT: '#B81D24',
          dark: '#92151B',
          bright: '#D9262E',
          soft: '#F5E3E4',
        },
        sage: {
          DEFAULT: '#1C5C45',
          bright: '#3B9A76',
          soft: '#E3EDE8',
        },
        chamber: {
          DEFAULT: '#121110',
          alt: '#1B1917',
          elevated: '#24211E',
        },
      },
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        editorial: ['"Newsreader"', 'Georgia', 'serif'],
        sans: ['"DM Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        sheet: '0 1px 2px rgba(20, 19, 17, 0.05), 0 12px 32px -18px rgba(20, 19, 17, 0.14)',
        exhibit: '0 18px 40px -20px rgba(0, 0, 0, 0.65)',
      },
    },
  },
  plugins: [],
};
