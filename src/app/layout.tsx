import type { Metadata } from 'next';
import { Inter, Sora } from 'next/font/google';
import { siteUrl } from '@/lib/server/site';
import './globals.css';

// Same families as MTK Codex.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const sora = Sora({ subsets: ['latin'], variable: '--font-sora', display: 'swap' });

const description = 'Find businesses, check their websites and prepare offers backed by evidence.';
const base = siteUrl();

export const metadata: Metadata = {
  ...(base ? { metadataBase: new URL(base) } : {}),
  title: 'MTK Prospect AI by MTK Codex',
  description,
  applicationName: 'MTK Prospect AI',
  openGraph: { type: 'website', siteName: 'MTK Prospect AI', title: 'MTK Prospect AI', description },
  twitter: { card: 'summary', title: 'MTK Prospect AI', description },
};

// Same boot script as MTK Codex: dark by default, motion setting before paint.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');document.documentElement.classList.toggle('dark',t?t==='dark':true);document.documentElement.dataset.motion=localStorage.getItem('motion')==='off'?'off':'on';}catch(e){document.documentElement.classList.add('dark');}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${sora.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
