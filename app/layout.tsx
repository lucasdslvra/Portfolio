import { SpeedInsights } from '@vercel/speed-insights/next';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { Analytics } from '@/components/Analytics';
import { START_LIGHTS_SCRIPT, StartLights } from '@/components/StartLights';
import { SITE_NAME, SITE_URL } from '@/lib/site';
import './globals.css';

/*
 * Polices servies par le site (app/fonts, sous-ensemble latin de Google Fonts, licence OFL) : le build ne dépend
 * pas de Google, dont une réponse inattendue suffit à le faire échouer. next/font veut les plages unicode écrites
 * en entier ; elles laissent les flèches à la police du système.
 */
const hanken = localFont({
  src: './fonts/hanken-grotesk.woff2',
  weight: '400 700',
  style: 'normal',
  variable: '--font-hanken',
  display: 'swap',
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
    },
  ],
});

// Habillage TV uniquement : pas de préchargement, la police n'est utile qu'au survol.
const barlow = localFont({
  src: [
    { path: './fonts/barlow-condensed-500.woff2', weight: '500', style: 'normal' },
    { path: './fonts/barlow-condensed-600.woff2', weight: '600', style: 'normal' },
    { path: './fonts/barlow-condensed-700.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-barlow',
  display: 'swap',
  preload: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
    },
  ],
});

const description =
  "Moi c'est Lucas Da Silveira, étudiant en informatique passionné de développement. Un tour du circuit de Magny-Cours, un projet par virage.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Lucas Da Silveira - Portfolio | Étudiant en informatique',
    template: '%s - Lucas Da Silveira',
  },
  description,
  applicationName: SITE_NAME,
  authors: [{ name: SITE_NAME, url: SITE_URL }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  keywords: [
    'Lucas Da Silveira',
    'Lucas Da Silveira portfolio',
    'Lucas Da Silveira développeur',
    'ldasilveira',
    'lucasdslvra',
    'développeur web',
    'étudiant en informatique',
    'Next.js',
    'React',
    'TypeScript',
    'Symfony',
  ],
  alternates: { canonical: '/' },
  openGraph: {
    title: 'Lucas Da Silveira - Portfolio',
    description,
    url: SITE_URL,
    siteName: SITE_NAME,
    locale: 'fr_FR',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Lucas Da Silveira - Portfolio',
    description,
  },
  robots: {
    // Pour tous les moteurs : extraits et images d'aperçu sans limite.
    index: true,
    follow: true,
    'max-video-preview': -1,
    'max-image-preview': 'large',
    'max-snippet': -1,
    // Google n'affiche pas de vignette : il choisissait une capture de projet. En cas de conflit, il suit la règle la
    // plus stricte. Les partages de lien (Discord, Teams…) utilisent openGraph, sans rapport avec ce réglage.
    googleBot: { index: true, follow: true, 'max-video-preview': -1, 'max-image-preview': 'none', 'max-snippet': -1 },
  },
  themeColor: '#FFFFFF',
  colorScheme: 'light',
  verification: {
    // Code fourni par Google Search Console (balise HTML).
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning : le script des feux de départ ajoute data-intro et --intro-hold avant l'hydratation.
    <html lang="fr" className={`${hanken.variable} ${barlow.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: START_LIGHTS_SCRIPT }} />
        <Analytics />
      </head>
      <body>
        <StartLights />
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
