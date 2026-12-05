/**
 * Centralized Design Token System for MyTime.
 * Adapted from the Al-Ahsan portal design language: brand blue on white,
 * a soft slate page background, light gray borders and soft shadows.
 */
export const MYTIME_TOKENS = {
  colors: {
    background: '#F8FAFC',
    surface: '#FFFFFF',
    primary: '#4A90E2',
    primaryHover: '#3A76C1',
    primaryDark: '#3A75C4',
    secondary: '#1E5FAF',
    text: '#1F2937',
    heading: '#111827',
    muted: '#6B7280',
    onPrimary: '#FFFFFF',
    border: '#E5E7EB',
    iconPrimary: '#4A90E2',
    active: '#4A90E2',
  },
  typography: {
    sans: '"Poppins", "Noto Sans Bengali", system-ui, -apple-system, sans-serif',
    mono: '"Poppins", "Noto Sans Bengali", ui-monospace, monospace',
  },
  radii: {
    hero: '24px',
    card: '16px',
    control: '10px',
    inner: '8px',
  },
  shadows: {
    card: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
    hero: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  },
} as const;
