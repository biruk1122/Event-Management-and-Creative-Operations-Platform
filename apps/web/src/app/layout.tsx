import type { Metadata } from "next";
import {
  Geist,
  Geist_Mono,
  Inter,
  JetBrains_Mono,
  Manrope,
  Space_Grotesk,
} from "next/font/google";

import { AppProviders } from "@/components/providers/app-providers";
import { NavigationTrailTracker } from "@/features/navigation/components/navigation-trail-tracker";
import { ApplicationShell } from "@/components/shell/application-shell";
import { Suspense } from "react";

import "./globals.css";
import "@/components/shell/shell.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The New report modal's approved design type. Only CSS variables are set
// here; nothing else uses them, and they load only when that modal renders.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  preload: false,
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  preload: false,
});

// The Analytics page's approved design type: Manrope headings, JetBrains
// Mono IDs (Inter body, above). Variables only; they load where used.
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  preload: false,
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "Nexo Operations",
    template: "%s | Nexo Operations",
  },
  description:
    "The unified event management and creative operations workspace.",
};

const THEME_INIT_SCRIPT = `
  try {
    var t = localStorage.getItem("lela:theme");
    var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (dark) document.documentElement.classList.add("dark");
  } catch (e) {}
`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${inter.variable} ${spaceGrotesk.variable} ${manrope.variable} ${jetbrainsMono.variable} h-full antialiased`}
      // The theme-init script below adds "dark" before hydration when that
      // preference is stored/system-detected; this class diff is expected
      // and does not affect any other rendered content.
      suppressHydrationWarning
    >
      <head>
        {/* Applies the saved/system theme before first paint, avoiding a
         * light-mode flash when the stored or system preference is dark. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <AppProviders>
          <NavigationTrailTracker />
          <Suspense fallback={children}>
            <ApplicationShell>{children}</ApplicationShell>
          </Suspense>
        </AppProviders>
      </body>
    </html>
  );
}
