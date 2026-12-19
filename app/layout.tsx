import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
import "./dash.css";
import "./jados-kit.css";
import "./jados.css";
import "./jados-ios.css";
import "./jados-surfaces.css";
import "./jados-blueprint.css";
import "./jados-meals.css";
import DashTheme from "@/components/dash/DashTheme";
import AppChrome from "@/components/AppChrome";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";
import ClientErrorHook from "@/components/ClientErrorHook";
import ZodJitless from "@/components/ZodJitless";
import InstallPromptCapture from "@/components/InstallPromptCapture";
import SyncBootstrap from "@/components/SyncBootstrap";
import AuthGate from "@/components/AuthGate";
import DevFreshnessBanner from "@/components/DevFreshnessBanner";
import { NONCE_HEADER } from "@/lib/security-headers";
import { GROUND_BOOT_SCRIPT } from "@/lib/design/ground-boot";
import GroundTheme from "@/components/GroundTheme";
import { DEFAULT_GROUND } from "@/lib/design/grounds";
import { THEME_COLOR } from "@/lib/design/theme-color";
import { readAppCapabilities } from "@/lib/capabilities";
import SectionHue from "@/components/SectionHue";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

const display = localFont({ src: "./fonts/Archivo-Variable.ttf", weight: "100 900", variable: "--font-display-face", display: "swap" });
const sans = localFont({ src: "./fonts/Inter-Variable.ttf", weight: "100 900", variable: "--font-text-face", display: "swap" });
const accent = localFont({ src: "./fonts/InstrumentSerif-Italic.ttf", weight: "400", style: "italic", variable: "--font-accent-face", display: "swap" });

export const metadata: Metadata = {
  title: APP_NAME,
  other: { "design-source": "JADOS Round 3 · kit.css, motion.css, studio.css, dash.js and marks.js" },
  description: APP_TAGLINE,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: APP_NAME },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: THEME_COLOR, width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading headers forces per-request rendering so Next stamps its CSP nonce on scripts.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const capabilities = readAppCapabilities(process.env);
  const boot = 'if(window.jadasNative?.isNativeIOS)document.documentElement.dataset.ios="true";' + GROUND_BOOT_SCRIPT;
  return (
    <html lang="en" data-look="c" data-ground={DEFAULT_GROUND} suppressHydrationWarning data-card-step=""
      className={`${display.variable} ${sans.variable} ${accent.variable}`}>
      <body className="bg-paper text-charcoal antialiased">
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: boot }} />
        <ZodJitless /><ClientErrorHook /><DevFreshnessBanner />
        <CapabilitiesProvider value={capabilities}>
          <div className="harvest-ground" aria-hidden="true" />
          <SectionHue /><GroundTheme /><ServiceWorkerRegistrar /><SyncBootstrap /><InstallPromptCapture />
          <AuthGate><DashTheme>{children}<AppChrome /></DashTheme></AuthGate>
        </CapabilitiesProvider>
      </body>
    </html>
  );
}
