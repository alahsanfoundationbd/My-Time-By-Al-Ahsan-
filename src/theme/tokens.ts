/**
 * Centralized Design Token System for MyTime
 * Strict Brand Rule: Only White (#FFFFFF) and Primary Blue (#4A90E2),
 * with #000000 for readable body/heading text on White surfaces.
 */
export const MYTIME_TOKENS = {
  colors: {
    background: '#FFFFFF',
    primary: '#4A90E2',
    text: '#000000',
    heading: '#000000',
    onPrimary: '#FFFFFF',
    border: '#4A90E2',
    iconPrimary: '#4A90E2',
    active: '#4A90E2',
  },
  typography: {
    sans: '"Plus Jakarta Sans", "Noto Sans Bengali", system-ui, -apple-system, sans-serif',
    mono: '"JetBrains Mono", "Noto Sans Bengali", monospace',
  },
  radii: {
    card: '16px',
    control: '10px',
    inner: '8px',
  },
} as const;
