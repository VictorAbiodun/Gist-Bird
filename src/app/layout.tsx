import type { Metadata, Viewport } from 'next';
import { Analytics } from '@vercel/analytics/next';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/dm-sans';
import './globals.css';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { DarkModeInit } from '@/components/DarkModeInit';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://gist-bird.vercel.app';
const SITE_DESC =
  'Send random letters across campus and chat directly with friends by @username.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Gist Bird',
    template: '%s · Gist Bird',
  },
  description: SITE_DESC,
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/icon.svg', apple: '/icons/icon.svg' },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Gist Bird',
  },
  openGraph: {
    type: 'website',
    siteName: 'Gist Bird',
    title: 'Gist Bird — Campus Letters & Direct Chats',
    description: SITE_DESC,
    images: [
      {
        url: '/assets/og-preview.png',
        width: 1200,
        height: 630,
        alt: 'Gist Bird — Say what you really mean.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Gist Bird — Campus Letters & Direct Chats',
    description: SITE_DESC,
    images: ['/assets/og-preview.png'],
  },
};
export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F3FBF5' },
    { media: '(prefers-color-scheme: dark)', color: '#0E1A13' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

const THEME_SCRIPT = `try{var s=localStorage.getItem('gistbird_dark_mode');var d=s?s==='1':window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.classList.toggle('dark',d);}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <DarkModeInit />
        <ServiceWorkerRegister />
        <OfflineBanner />
        <div className="relative mx-auto flex min-h-dvh w-full max-w-[480px] flex-col overflow-x-hidden">{children}</div>
        <Analytics />
      </body>
    </html>
  );
}
