/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        sky: {
          50: 'rgb(var(--accent-50, 255 241 242) / <alpha-value>)',
          100: 'rgb(var(--accent-100, 255 228 230) / <alpha-value>)',
          200: 'rgb(var(--accent-200, 254 205 211) / <alpha-value>)',
          300: 'rgb(var(--accent-300, 253 164 175) / <alpha-value>)',
          400: 'rgb(var(--accent-400, 251 113 133) / <alpha-value>)',
          500: 'rgb(var(--accent-500, 244 63 94) / <alpha-value>)',
          600: 'rgb(var(--accent-600, 225 29 72) / <alpha-value>)',
          700: 'rgb(var(--accent-700, 190 18 60) / <alpha-value>)',
          800: 'rgb(var(--accent-800, 159 18 57) / <alpha-value>)',
          900: 'rgb(var(--accent-900, 136 19 55) / <alpha-value>)',
          950: 'rgb(var(--accent-950, 76 5 25) / <alpha-value>)',
        },
        banking: {
          50: 'rgb(var(--accent-50, 255 241 242) / <alpha-value>)',
          100: 'rgb(var(--accent-100, 255 228 230) / <alpha-value>)',
          500: 'rgb(var(--accent-600, 225 29 72) / <alpha-value>)',
          600: 'rgb(var(--accent-700, 190 18 60) / <alpha-value>)',
          700: 'rgb(var(--accent-700, 190 18 60) / <alpha-value>)',
          800: 'rgb(var(--accent-800, 159 18 57) / <alpha-value>)',
          900: 'rgb(var(--accent-900, 136 19 55) / <alpha-value>)',
          950: 'rgb(var(--accent-950, 76 5 25) / <alpha-value>)',
        },
        slate: {
          50: 'rgb(var(--slate-50, 248 250 252) / <alpha-value>)',
          100: 'rgb(var(--slate-100, 241 245 249) / <alpha-value>)',
          200: 'rgb(var(--slate-200, 226 232 240) / <alpha-value>)',
          300: 'rgb(var(--slate-300, 203 213 225) / <alpha-value>)',
          400: 'rgb(var(--slate-400, 148 163 184) / <alpha-value>)',
          500: 'rgb(var(--slate-500, 100 116 139) / <alpha-value>)',
          600: 'rgb(var(--slate-600, 71 85 105) / <alpha-value>)',
          700: 'rgb(var(--slate-700, 51 65 85) / <alpha-value>)',
          800: 'rgb(var(--slate-800, 30 41 59) / <alpha-value>)',
          900: 'rgb(var(--slate-900, 15 23 42) / <alpha-value>)',
          950: 'rgb(var(--slate-950, 2 6 23) / <alpha-value>)',
        },
      },
    },
  },
  plugins: [],
}
