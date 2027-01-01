import type { Metadata } from "next";
import localFont from "next/font/local";
import { LanguageProvider } from "@/i18n/LanguageContext";
import { GlobalStageOverlays } from "@/components/ui/GlobalStageOverlays";
import { RouteReadySignal } from "@/components/ui/routeReady";
import { DEFAULT_LOCALE, LOCALE_COOKIE_NAME } from "@/i18n/types";
import { siteUrl } from "@/lib/siteUrl";
import "./globals.css";

const ovoFont = localFont({
  src: "./fonts/Ovo-Regular.ttf",
  weight: "400",
  style: "normal",
  variable: "--font-ovo-local",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
});

const title = "Lunoris: Piece of Mind | Official Game Experience";
const description =
  "Explore five interconnected realms inside a young artist's fractured subconscious in Lunoris: Piece of Mind, an emotional 3D action-adventure for PC, PlayStation 5, and Xbox Series X|S.";

// Synchronously aligns <html lang> and <html dir> before first paint without forcing dynamic SSR cookies().
// The static HTML is English, so for other languages the page stays hidden (data-lang-pending, see
// globals.css) until LanguageProvider has the dictionary; the timer shows it anyway if that fails.
const LOCALE_BOOT_SCRIPT = `(function(){try{var k=${JSON.stringify(
  LOCALE_COOKIE_NAME
)};var m=document.cookie.match(new RegExp("(?:^|;\\\\s*)"+k+"=([^;]+)"));var v=m?decodeURIComponent(m[1]):localStorage.getItem(k);var ok={en:1,ru:1,ar:1,de:1,fr:1,es:1,zh:1,ja:1};var l=v&&ok[v]?v:"en";var d=document.documentElement;d.lang=l;d.dir=l==="ar"?"rtl":"ltr";if(l!=="en"){d.setAttribute("data-lang-pending",l);setTimeout(function(){d.removeAttribute("data-lang-pending")},1200)}}catch(e){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  icons: {
    icon: { url: "/assets/logo-icon-96.png", type: "image/png", sizes: "96x96" },
    apple: { url: "/assets/logo-icon-180.png", type: "image/png", sizes: "180x180" },
  },
  openGraph: {
    type: "website",
    siteName: "Lunoris: Piece of Mind",
    title,
    description,
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang={DEFAULT_LOCALE}
      dir="ltr"
      data-scroll-behavior="smooth"
      className={ovoFont.variable}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOCALE_BOOT_SCRIPT }} />
      </head>
      <body>
        <LanguageProvider>
          <GlobalStageOverlays />
          <RouteReadySignal />
          {children}
        </LanguageProvider>
      </body>
    </html>
  );
}
