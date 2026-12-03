import type { Metadata, Viewport } from "next";
import "./fonts.css";
import "./globals.css";
import { Providers } from "./providers";
import { BugReporterWrapper } from "@/components/bug-reporter-wrapper";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { InlineScript } from "@/components/shell/inline-script";
import { SilentUpdater } from "@/components/pwa/silent-updater";
import { APPEARANCE_INIT_SCRIPT, appearanceCss } from "@/lib/appearance";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { TYPE_SCALE_INIT_SCRIPT } from "@/lib/type-scale";

/**
 * FONTS ARE SELF-HOSTED (2026-10-30) — `app/fonts.css` declares them from
 * `public/fonts`, and nothing contacts Google at build time or run time. They
 * were `next/font/google` until a bad answer from Google failed a Vercel build
 * with no code change ("An error occurred in next/font").
 *
 * Inter is the app's typeface (swapped in from Archivo 2026-09-08 for a
 * narrower, UI-grade face with real tabular figures; the 600/700 weight
 * hierarchy carries over). Its file covers 400–800 only, the five weights the
 * typography system uses. `--font-inter`, which `globals.css` points
 * `--font-sans` at, is set in fonts.css — the ONE place the typeface is named.
 *
 * Plex, Source Sans 3 and Roboto are the appearance themes' faces
 * (lib/appearance.ts, the topbar "T" menu). They are declared but never
 * preloaded: a browser fetches a file only when a rule actually USES that
 * family, so only an operator who picked Carbon ever downloads Plex.
 * Fluent's Segoe UI is a Windows system face and needs no file.
 */

export const metadata: Metadata = {
  title: "Garment ERP",
  description: "Garment ERP — demo garment export system",
  applicationName: "Garment ERP",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Garment ERP" },
  icons: { apple: "/icons/apple-touch-icon-180x180.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The app stays fixed on a phone — no pinch zoom, and no iOS jump-zoom when
  // a field under 16px takes focus (user 2026-11-21: "zoom panna kudathu").
  // globals.css adds `touch-action: pan-x pan-y` for iOS Safari, which ignores
  // userScalable. Photo viewers zoom with their own touch handlers.
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0d12" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning is required, not defensive: THEME_INIT_SCRIPT
    // mutates <html>'s className before React hydrates, so the server markup
    // and the live DOM legitimately differ on this one element.
    //
    // translate="no" + the `notranslate` meta: Chrome's page translation
    // rewrites text nodes in place (wrapping them in <font>), so the next time
    // React removes or replaces one it throws "Failed to execute 'removeChild'
    // on 'Node'" and the screen dies (2026-10-06). The app's own code moves no
    // React-owned node, so a translator is the one thing that can. Codes,
    // names and quantities are not prose to translate in any case.
    <html
      lang="en"
      translate="no"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <meta name="google" content="notranslate" />
        {/* Inter's latin file is on every screen — fetch it with the page
            rather than after the CSS is parsed (what next/font did). */}
        <link rel="preload" href="/fonts/inter/latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/*
         * Applies the stored theme before first paint. A raw inline <script> —
         * not next/script — because only inline-in-head is guaranteed to run
         * synchronously ahead of paint, which is the entire point: anything
         * later means a white flash on every load for dark-mode users.
         * Through `InlineScript` so a client render emits it inert instead of
         * tripping React's "Encountered a script tag" console error.
         */}
        <InlineScript html={THEME_INIT_SCRIPT} />
        {/* Compact text, applied pre-paint for the same no-flash reason. */}
        <InlineScript html={TYPE_SCALE_INIT_SCRIPT} />
        {/* Appearance theme (font + blue), same pre-paint reason; its
            stylesheet is generated from the one registry in lib/appearance.ts. */}
        <InlineScript html={APPEARANCE_INIT_SCRIPT} />
        <style dangerouslySetInnerHTML={{ __html: appearanceCss() }} />
      </head>
      <body className="min-h-full flex flex-col">
        <BugReporterWrapper>
          <Providers>{children}</Providers>
        </BugReporterWrapper>
        <InstallPrompt />
        <SilentUpdater />
      </body>
    </html>
  );
}
