import type { Metadata, Viewport } from "next";
import { Figtree, Gabarito } from "next/font/google";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

// Both are variable and self-hosted by next/font: no third-party request, no
// render-blocking stylesheet, no layout shift. Gabarito is the round, friendly
// voice of every headline and name; Figtree is the quiet one for reading and
// for figures.
const gabarito = Gabarito({ subsets: ["latin"], variable: "--font-gabarito", display: "swap" });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" });

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "Bacon: wake up to the market, already read", template: "%s" },
  description: "One short page every day, before the US market opens: what mattered, and three to five ideas, each with what would prove it wrong. Bacon keeps score in public.",
  applicationName: "Bacon",
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Bacon" },
  formatDetection: { telephone: false },
  openGraph: { type: "website", siteName: "Bacon", title: "Bacon: wake up to the market, already read", description: "One short page every day, with three to five ideas and what would prove each one wrong. Bacon keeps score in public." },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F2F4F5" },
    { media: "(prefers-color-scheme: dark)", color: "#0C1114" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Android Chrome: shrink the layout viewport for the on-screen keyboard so the
  // chat composer and sheets stay above it (iOS handles this in the native shell).
  interactiveWidget: "resizes-content",
};

// Runs before first paint: apply a pinned theme and flag the native shell, so
// neither flashes in after hydration.
const BOOT = `try{var t=localStorage.getItem("bacon-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;if(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())document.documentElement.classList.add("is-native")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${gabarito.variable} ${figtree.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      </head>
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
