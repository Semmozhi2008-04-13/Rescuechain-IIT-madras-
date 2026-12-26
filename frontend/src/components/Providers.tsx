'use client';

import { ChakraProvider } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { rescueChainTheme } from '@/lib/theme';
import { AuthProvider } from './AuthContext';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ChakraProvider theme={rescueChainTheme}>
      <AuthProvider>{children}</AuthProvider>
    </ChakraProvider>
  );
}
