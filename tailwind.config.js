// Tailwind só gera variações como bg-lauda-accent/10 quando a cor aceita <alpha-value>.
const themeColor = name => `color-mix(in srgb, var(${name}) calc(<alpha-value> * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        lauda: {
          canvas: themeColor('--lauda-canvas'),
          paper: themeColor('--lauda-paper'),
          surface: themeColor('--lauda-surface'),
          sidebar: themeColor('--lauda-sidebar'),
          navActive: themeColor('--lauda-nav-active'),
          field: themeColor('--lauda-field'),
          ink: themeColor('--lauda-ink'),
          inkSoft: themeColor('--lauda-ink-soft'),
          line: themeColor('--lauda-line'),
          muted: themeColor('--lauda-muted'),
          accent: themeColor('--lauda-accent'),
          accentWarm: themeColor('--lauda-accent-warm'),
          danger: themeColor('--lauda-danger'),
          dangerSolid: themeColor('--lauda-danger-solid'),
          success: themeColor('--lauda-success'),
          media: themeColor('--lauda-media-name'),
          primary: themeColor('--lauda-primary'),
          primaryActive: themeColor('--lauda-primary-active'),
          primaryText: themeColor('--lauda-primary-text'),
          button: themeColor('--lauda-button'),
          buttonActive: themeColor('--lauda-button-active'),
        }
      }
    },
  },
  plugins: [],
}
