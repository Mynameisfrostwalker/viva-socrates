/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './client/index.html',
    './client/src/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#07080A',
          900: '#0B0D10',
          850: '#101318',
          800: '#151920',
          700: '#1F252F',
          600: '#2D3542',
        },
        vellum: {
          50: '#FAF7F0',
          100: '#F2EDE2',
          200: '#E5DCCB',
          300: '#D2C5AD',
          400: '#B6A58A',
          500: '#8F7F67',
        },
        brass: {
          300: '#E2C687',
          400: '#D4B06A',
          500: '#C49A4C',
          600: '#9E7834',
          700: '#725421',
        },
        arterial: {
          400: '#F04458',
          500: '#D62839',
          600: '#B5172A',
          700: '#8A1020',
          900: '#3D0710',
        },
        formalin: {
          400: '#82A896',
          500: '#648C79',
          600: '#496C5C',
        },
      },
      fontFamily: {
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        plaque: '0 24px 60px -20px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(226, 198, 135, 0.14)',
        arterial: '0 0 45px -8px rgba(214, 40, 57, 0.45)',
        brass: '0 0 36px -10px rgba(196, 154, 76, 0.35)',
      },
      backgroundImage: {
        'radial-hall': 'radial-gradient(ellipse at 50% 0%, rgba(196, 154, 76, 0.09) 0%, rgba(11, 13, 16, 0) 65%)',
        'radial-impossible': 'radial-gradient(ellipse at 50% 0%, rgba(181, 23, 42, 0.22) 0%, rgba(7, 8, 10, 0) 68%)',
      },
      keyframes: {
        'pulse-slow': {
          '0%, 100%': { opacity: '0.45' },
          '50%': { opacity: '0.95' },
        },
        'ecg-sweep': {
          '0%': { strokeDashoffset: '480' },
          '100%': { strokeDashoffset: '0' },
        },
      },
      animation: {
        'pulse-slow': 'pulse-slow 3.5s ease-in-out infinite',
        'ecg-sweep': 'ecg-sweep 2.8s linear infinite',
      },
    },
  },
  plugins: [],
};
