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
          50: 'rgb(var(--accent-50, 240 249 255) / <alpha-value>)',
          100: 'rgb(var(--accent-100, 224 242 254) / <alpha-value>)',
          200: 'rgb(var(--accent-200, 186 230 253) / <alpha-value>)',
          300: 'rgb(var(--accent-300, 125 211 252) / <alpha-value>)',
          400: 'rgb(var(--accent-400, 56 189 248) / <alpha-value>)',
          500: 'rgb(var(--accent-500, 14 165 233) / <alpha-value>)',
          600: 'rgb(var(--accent-600, 2 132 199) / <alpha-value>)',
          700: 'rgb(var(--accent-700, 3 105 161) / <alpha-value>)',
          800: 'rgb(var(--accent-800, 7 89 133) / <alpha-value>)',
          900: 'rgb(var(--accent-900, 12 74 110) / <alpha-value>)',
          950: 'rgb(var(--accent-950, 8 47 73) / <alpha-value>)',
        },
        banking: {
          50: 'rgb(var(--accent-50, 240 247 255) / <alpha-value>)',
          100: 'rgb(var(--accent-100, 224 239 254) / <alpha-value>)',
          500: 'rgb(var(--accent-600, 2 132 199) / <alpha-value>)',
          600: 'rgb(var(--accent-700, 3 105 161) / <alpha-value>)',
          700: 'rgb(var(--accent-700, 7 89 133) / <alpha-value>)',
          800: 'rgb(var(--accent-800, 12 74 110) / <alpha-value>)',
          900: 'rgb(var(--accent-900, 8 47 73) / <alpha-value>)',
          950: 'rgb(var(--accent-950, 3 23 38) / <alpha-value>)',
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
