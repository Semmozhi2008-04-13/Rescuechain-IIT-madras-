import { extendTheme } from '@chakra-ui/react';

/**
 * RescueChain Unified Design System
 * Light-first operational palette: navy headers, slate surfaces, semantic status colors.
 */
export const rescueChainTheme = extendTheme({
  colors: {
    navy: {
      50: '#eef2f7',
      100: '#d5dde9',
      200: '#b3c1d6',
      300: '#889ec0',
      400: '#5e79a3',
      500: '#3f5a85',
      600: '#2d4368',
      700: '#1e2f4d',
      800: '#142038',
      900: '#0f172a',
      950: '#0b1220',
    },
    brand: {
      50: '#eff6ff',
      100: '#dbeafe',
      200: '#bfdbfe',
      300: '#93c5fd',
      400: '#60a5fa',
      500: '#2563eb',
      600: '#1d4ed8',
      700: '#1e40af',
      800: '#1e3a8a',
      900: '#172554',
    },
  },
  fonts: {
    heading: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`,
    body: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`,
  },
  radii: {
    md: '0.5rem',
    lg: '0.75rem',
    xl: '1rem',
  },
  styles: {
    global: {
      'html, body': {
        bg: '#f1f5f9',
        color: '#0f172a',
        fontFeatureSettings: '"cv02", "cv03", "cv04", "cv11"',
      },
      '*:focus-visible': {
        outline: '2px solid #2563eb',
        outlineOffset: '2px',
      },
    },
  },
  components: {
    Button: {
      defaultProps: {
        borderRadius: 'md',
      },
      baseStyle: {
        fontWeight: '600',
        borderRadius: 'md',
        _focusVisible: {
          boxShadow: '0 0 0 3px rgba(37, 99, 235, 0.35)',
        },
      },
    },
    Badge: {
      baseStyle: {
        borderRadius: 'full',
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: '0.03em',
        px: 2,
        py: 0.5,
      },
    },
    Input: {
      defaultProps: {
        focusBorderColor: 'brand.500',
      },
    },
    Select: {
      defaultProps: {
        focusBorderColor: 'brand.500',
      },
    },
    Textarea: {
      defaultProps: {
        focusBorderColor: 'brand.500',
      },
    },
    Tabs: {
      defaultProps: {
        colorScheme: 'blue',
      },
    },
    Table: {
      variants: {
        simple: {
          th: {
            color: 'gray.500',
            fontSize: '0.68rem',
            letterSpacing: '0.05em',
            borderColor: 'gray.200',
          },
          td: {
            borderColor: 'gray.100',
          },
        },
      },
    },
  },
});
