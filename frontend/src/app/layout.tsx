import './globals.css';
import type { ReactNode } from 'react';
import { Providers } from '@/components/Providers';

export const metadata = {
  title: 'RescueChain',
  description: 'GPS-enabled emergency hospital intelligence and referral coordination platform',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
